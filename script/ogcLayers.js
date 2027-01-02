// MapServer/MapCache layers and opt-in attribute inspection.
(() => {
    const C = window.Cesium;
    const viewer = window.CesiumViewer;
    if (!C || !viewer) return;
    const layers = [];
    const wfsEntities = new WeakMap();
    let panel, form, output, list, inspect, revision = 0, localTileSequence = 0;
    const selection = [];
    let selectedLayer, restoreStyle;

    function clearSelection() {
        restoreStyle?.();
        restoreStyle = undefined;
        for (const entity of selection) viewer.entities.remove(entity);
        selection.length = 0;
        selectedLayer = undefined;
        viewer.scene.requestRender();
    }

    function highlightEntity(entity) {
        const undo = [];
        const change = (graphic, key, value) => {
            if (!graphic) return;
            const previous = graphic[key];
            undo.push(() => { graphic[key] = previous; });
            graphic[key] = value;
        };
        change(entity.point, 'color', C.Color.RED);
        change(entity.billboard, 'color', C.Color.RED);
        change(entity.polyline, 'material', C.Color.RED);
        change(entity.polygon, 'material', C.Color.RED.withAlpha(0.55));
        restoreStyle = () => undo.forEach(restore => restore());
        viewer.scene.requestRender();
    }

    function geoJsonHit(feature) {
        return {name:feature.id, attributeText:JSON.stringify(feature.properties || {}), geometry:feature.geometry};
    }

    function highlightGeoJson(layer, geometry) {
        if (!geometry) return;
        selectedLayer = layer;
        const add = value => selection.push(viewer.entities.add(value));
        const positions = coords => coords.map(p => C.Cartesian3.fromDegrees(p[0],p[1]));
        const line = coords => {
            if (coords?.length >= 2) add({polyline:{positions:positions(coords),material:C.Color.RED,
                clampToGround:true,width:4}});
        };
        const polygon = rings => {
            if (rings?.[0]?.length < 4 || !rings?.length) return;
            rings.forEach(line);
            add({polygon:{hierarchy:new C.PolygonHierarchy(positions(rings[0]),
                rings.slice(1).map(ring => new C.PolygonHierarchy(positions(ring)))),
                material:C.Color.RED.withAlpha(0.4)}});
        };
        const point = p => add({position:C.Cartesian3.fromDegrees(p[0],p[1]),point:{
            pixelSize:12,color:C.Color.RED,heightReference:C.HeightReference.CLAMP_TO_GROUND}});
        const draw = g => {
            switch (g?.type) {
                case 'Point': point(g.coordinates); break;
                case 'MultiPoint': g.coordinates.forEach(point); break;
                case 'LineString': line(g.coordinates); break;
                case 'MultiLineString': g.coordinates.forEach(line); break;
                case 'Polygon': polygon(g.coordinates); break;
                case 'MultiPolygon': g.coordinates.forEach(polygon); break;
                case 'GeometryCollection': g.geometries.forEach(draw); break;
            }
        };
        draw(geometry);
        viewer.scene.requestRender();
    }

    function highlight(feature) {
        const geometry = feature?.selectionGeometry?.();
        if (!geometry) return;
        selectedLayer = feature.imageryLayer;
        const red = C.Color.RED;
        const add = options => selection.push(viewer.entities.add(options));
        if (geometry.type === 1) {
            const icon = geometry.iconWidth > 0 && geometry.iconHeight > 0;
            let frame;
            if (icon) {
                frame = document.createElement('canvas');
                frame.width = Math.ceil(geometry.iconWidth + 8);
                frame.height = Math.ceil(geometry.iconHeight + 8);
                const ctx = frame.getContext('2d');
                ctx.strokeStyle = '#ff0000';
                ctx.lineWidth = 2;
                ctx.strokeRect(1,1,frame.width-2,frame.height-2);
            }
            for (const p of geometry.parts.flat()) {
                const position = C.Cartesian3.fromRadians(p.longitude,p.latitude);
                const ground = {heightReference:C.HeightReference.CLAMP_TO_GROUND};
                add(icon ? {position,billboard:{...ground,image:frame}} : {
                    position,point:{...ground,pixelSize:Math.max(8,2*(geometry.radius || 3)+6),
                        color:C.Color.TRANSPARENT,outlineColor:red,outlineWidth:2}
                });
            }
        } else {
            const polygons = [];
            for (const part of geometry.parts) {
                if (part.length < (geometry.type === 3 ? 3 : 2)) continue;
                const positions = part.map(p => C.Cartesian3.fromRadians(p.longitude,p.latitude));
                const closed = geometry.type === 3;
                add({polyline:{positions:closed ? [...positions,positions[0]] : positions,
                    clampToGround:true,width:3,material:red,classificationType:C.ClassificationType.TERRAIN}});
                if (!closed) continue;
                // MVT exterior rings are clockwise in tile coordinates; holes follow their exterior.
                const area = part.reduce((sum,p,i) => {
                    const q = part[(i+1)%part.length];
                    return sum + (p.longitude-part[0].longitude)*(q.latitude-part[0].latitude)
                        - (q.longitude-part[0].longitude)*(p.latitude-part[0].latitude);
                },0);
                if (area < 0 || !polygons.length) polygons.push(new C.PolygonHierarchy(positions));
                else if (area > 0) polygons.at(-1).holes.push(new C.PolygonHierarchy(positions));
            }
            for (const hierarchy of polygons) add({polygon:{hierarchy,material:red.withAlpha(0.25),
                classificationType:C.ClassificationType.TERRAIN}});
        }
        viewer.scene.requestRender();
    }

    function clearLayerSelection(layer) {
        ++revision;
        if (layer === selectedLayer) {
            clearSelection();
            window.MapPropertiesDock?.show([]);
        }
    }

    function serviceUrl(base, params) {
        const url = new URL(base, location.href);
        if (!['http:', 'https:'].includes(url.protocol)) throw new Error('HTTP(S) 주소를 입력하세요.');
        for (const name of [...url.searchParams.keys()]) {
            if (Object.keys(params).some(key => key.toLowerCase() === name.toLowerCase())) url.searchParams.delete(name);
        }
        for (const [key, value] of Object.entries(params)) if (value != null) url.searchParams.set(key, value);
        return url.href;
    }

    function wmsText(response) {
        const raw = response.trim();
        if (/<(?:\w+:)?(?:ServiceException|ExceptionReport)\b/i.test(raw)) throw new Error('WMS 속성 조회가 거부되었습니다.');
        if (!raw || /^(?:GetFeatureInfo results:\s*)?(?:Search returned no results\.?|No features found\.?)?$/i.test(raw)) return [];
        const fields = [];
        let row = Object.create(null);
        const flush = () => {
            if (Object.keys(row).length) fields.push({attributeText:JSON.stringify(row)});
            row = Object.create(null);
        };
        for (const line of raw.split(/\r?\n/)) {
            if (/^\s*Feature\s+/i.test(line)) { flush(); continue; }
            const match = /^\s*([^=]+?)\s*=\s*(.*)$/.exec(line);
            if (match) row[match[1]] = match[2].replace(/^(['"])(.*)\1$/,'$2');
        }
        flush();
        return fields.length ? fields : [{attributeText:raw}];
    }

    function wms(url, layer, sld, version = '1.1.1', format = 'image/png', infoFormat) {
        return new C.WebMapServiceImageryProvider({
            url: serviceUrl(url, {}), layers: layer,
            parameters: { version, format, transparent: true, ...(sld && { sld }) },
            getFeatureInfoParameters: { version, feature_count: 10, ...(sld && { sld }) },
            getFeatureInfoFormats: [
                ...(/json/i.test(infoFormat || '') ? [new C.GetFeatureInfoFormat('json',infoFormat,
                    data => (data.features || []).map(geoJsonHit))] : []),
                new C.GetFeatureInfoFormat('text', 'text/plain', wmsText)]
        });
    }

    function attachWmtsIdentify(provider, config) {
        const kind = config.queryType || (config.queryUrl ? 'WFS' : '');
        const name = config.queryLayer || config.layer;
        if (kind === 'WMS' && config.queryUrl) {
            const linked = wms(config.queryUrl,name,undefined,config.queryVersion || '1.1.1',
                undefined,config.infoFormat);
            provider.pickFeatures = (_x,_y,z,lon,lat) => {
                const tile = linked.tilingScheme.positionToTileXY(new C.Cartographic(lon,lat),z);
                return tile && Promise.resolve(linked.pickFeatures(tile.x,tile.y,z,lon,lat)).catch(()=>[]);
            };
        } else if (kind === 'WFS' && config.queryUrl) {
            provider.pickFeatures = async (_x,_y,_z,lon,lat) => {
                const degrees = [C.Math.toDegrees(lon),C.Math.toDegrees(lat)];
                const [x,y] = degrees, d = 0.0002;
                try {
                    const response = await fetch(serviceUrl(config.queryUrl,{
                        service:'WFS',version:'1.0.0',request:'GetFeature',typeName:name,
                        srsName:'EPSG:4326',outputFormat:'geojson',maxFeatures:10,
                        bbox:[x-d,y-d,x+d,y+d,'EPSG:4326'].join(',')
                    }),{signal:AbortSignal.timeout(10000)});
                    if (response.ok) {
                        const data = await response.json();
                        if (Array.isArray(data.features)) return data.features.map(geoJsonHit);
                    }
                } catch { /* GML fallback for attribute-only WFS servers. */ }
                return queryAt(config,Promise.resolve([]),new C.Cartographic(lon,lat))
                    .then(values=>values.map(value=>({attributeText:JSON.stringify(value)})),()=>[]);
            };
        } else if (config.infoFormat) {
            provider.pickFeatures = async (x,y,z,lon,lat) => {
                try {
                    const scheme = provider.tilingScheme;
                    const rect = scheme.tileXYToNativeRectangle(x,y,z);
                    const point = scheme.projection.project(new C.Cartographic(lon,lat));
                    const pixel = (u,size) => Math.max(0,Math.min(size-1,Math.floor(u*size)));
                    const url = serviceUrl(config.url,{
                        SERVICE:'WMTS',REQUEST:'GetFeatureInfo',VERSION:'1.0.0',LAYER:config.layer,
                        STYLE:config.serviceStyle || 'default',TILEMATRIXSET:config.matrix || 'GoogleMapsCompatible',
                        TILEMATRIX:z,TILEROW:y,TILECOL:x,INFOFORMAT:config.infoFormat,
                        I:pixel((point.x-rect.west)/(rect.east-rect.west),provider.tileWidth),
                        J:pixel((rect.north-point.y)/(rect.north-rect.south),provider.tileHeight)
                    });
                    const r = await fetch(url,{signal:AbortSignal.timeout(10000)});
                    if (!r.ok) return [];
                    const raw = await r.text();
                    if (/json/i.test(config.infoFormat)) return (JSON.parse(raw).features || []).map(geoJsonHit);
                    return wmsText(raw);
                } catch { return []; }
            };
        } else return false;
        return true;
    }

    async function addLayer(config, catalog = false) {
        const { type, url, layer, sld, matrix } = config;
        const local = ['LOCAL_RASTER', 'LOCAL_MVT'].includes(type);
        if (!url || (!local && type !== 'XYZ' && !layer)) throw new Error('서비스 주소와 레이어 이름을 확인하세요.');
        let tileUrl = url, tileMetadata;
        if (local) {
            const parts = url.trim().replace(/\\/g, '/').split('/');
            const extension = type === 'LOCAL_MVT' ? /\.(pbf|mvt)$/i : /\.(png|jpe?g|webp)$/i;
            if (parts.some(part => !part || part === '.' || part === '..' || /[:?#]/.test(part)) ||
                !/\{z\}\/\{x\}\/\{(?:y|reverseY)\}\.[a-z]+$/i.test(parts.join('/')) ||
                !extension.test(parts.at(-1))) {
                throw new Error('D:/map/tiledata 기준 상대 경로와 타일 형식을 확인하세요.');
            }
            tileUrl = '/tiledata/' + parts.map(p => encodeURIComponent(p)
                .replace(/%7B(z|x|y|reverseY)%7D/g, '{$1}')).join('/');
            if (catalog && (!config.maxZoom || config.cib)) {
                try {
                    const coverage = config.cib ? '&coverage=1&extension=' + parts.at(-1).split('.').at(-1) : '';
                    const response = await fetch('/api/tile-levels?directory=' +
                        encodeURIComponent(parts.slice(0,-3).join('/')) + coverage, {signal:AbortSignal.timeout(10000)});
                    if (response.ok) tileMetadata = await response.json();
                } catch { /* Use the default if a separate zoom list is unavailable. */ }
            }
        } else serviceUrl(url, {});
        const maximumLevel = config.maxZoom === '' || config.maxZoom == null ? (tileMetadata?.maxZoom ?? 22) : Number(config.maxZoom);
        if (!Number.isInteger(maximumLevel) || maximumLevel < 0 || maximumLevel > 30)
            throw new Error('최대 확대 단계는 0~30 사이 정수여야 합니다.');
        const entry = { ...config };
        let rules;
        if (type === 'LOCAL_MVT' && sld) {
            const address = catalog && /^\/(tile-styles|tiledata)\//.test(sld) ? sld :
                /^https?:\/\//i.test(sld) ? serviceUrl(sld,{}) :
                '/tiledata/' + sld.replace(/\\/g,'/').split('/').map(part => {
                    if (!part || part === '.' || part === '..' || /[:?#]/.test(part))
                        throw new Error('SLD는 타일 폴더 기준 상대 경로를 입력하세요.');
                    return encodeURIComponent(part);
                }).join('/');
            const result = await fetch(address,{signal:AbortSignal.timeout(10000)});
            if (!result.ok) throw new Error('SLD를 읽을 수 없습니다: HTTP ' + result.status);
            rules = window.LocalVectorTiles.parseSld(await result.text(),[config.styleLayer,config.sourceLayer,config.alternateSourceLayer]);
            await window.LocalVectorTiles.loadIcons(rules,result.url || address);
        }
        if (type === 'WFS') {
            const version = config.version === '1.1.1' ? '1.1.0' : config.version || '2.0.0';
            const source = await C.GeoJsonDataSource.load(serviceUrl(url, {
                service: 'WFS', version, request: 'GetFeature',
                [version.startsWith('2') ? 'typeNames' : 'typeName']: layer,
                srsName: 'EPSG:4326', outputFormat: 'geojson',
                count: null, maxFeatures: null, startIndex: null
            }), { clampToGround: true });
            source.name = layer;
            entry.source = await viewer.dataSources.add(source);
            entry.entities = new Set(source.entities.values);
            for (const entity of entry.entities) wfsEntities.set(entity,entry);
        } else {
            let cibOptions = {};
            if (config.cib) {
                // MapMake exports XYZ in Web Mercator. MapSources.SRS can
                // describe the input imagery and is not the output grid.
                const tilingScheme = new C.WebMercatorTilingScheme();
                const minimumLevel = tileMetadata?.minZoom;
                const coverage = tileMetadata?.coverage;
                if (!coverage || !Number.isInteger(minimumLevel) || minimumLevel > maximumLevel)
                    throw new Error('CIB 타일의 확대 범위와 실제 타일 위치를 확인하지 못했습니다.');
                const flip = /\{reverseY\}/.test(tileUrl);
                const count = tilingScheme.getNumberOfYTilesAtLevel(minimumLevel);
                const northY = flip ? count - 1 - coverage.maxY : coverage.minY;
                const southY = flip ? count - 1 - coverage.minY : coverage.maxY;
                const nw = tilingScheme.tileXYToRectangle(coverage.minX,northY,minimumLevel);
                const se = tilingScheme.tileXYToRectangle(coverage.maxX,southY,minimumLevel);
                // Keep the coverage corners strictly inside the included
                // tiles. On an exact grid line Cesium can pick the adjacent
                // tile, whose intersection has zero area.
                const pad = 1e-9;
                cibOptions = {tilingScheme,minimumLevel,rectangle:new C.Rectangle(
                    nw.west + pad,se.south + pad,se.east - pad,nw.north - pad)};
            }
            const provider = type === 'WMS' ? wms(url, layer, sld, config.version || undefined, config.format || undefined,config.infoFormat)
                : type === 'WMTS' ? new C.WebMapTileServiceImageryProvider({
                    url: serviceUrl(url, {}), layer, style: config.serviceStyle || 'default', format: config.format || 'image/png',
                    tileMatrixSetID: matrix || 'GoogleMapsCompatible', tilingScheme: new C.WebMercatorTilingScheme()
                }) : type === 'LOCAL_MVT' ? window.LocalVectorTiles.createProvider(C, tileUrl, maximumLevel, {
                    sourceLayer: config.sourceLayer, alternateSourceLayer: config.alternateSourceLayer,
                    stroke: '#e9f7ff', fill: 'rgba(36,168,230,0.4)', rules
                }) : new C.UrlTemplateImageryProvider({
                    url: tileUrl.trim(), enablePickFeatures: false, maximumLevel, ...cibOptions
                });
            entry.imagery = viewer.imageryLayers.addImageryProvider(provider);
            if (type === 'WMS' || type === 'LOCAL_MVT') entry.query = provider;
            if (type === 'WMS' && config.queryType === 'WFS' && config.queryUrl) {
                const ownIdentify = provider.pickFeatures.bind(provider);
                attachWmtsIdentify(provider,config);
                const linkedIdentify = provider.pickFeatures;
                provider.pickFeatures = async (...args) => {
                    const hits = await Promise.resolve().then(() => ownIdentify(...args)).catch(() => []);
                    if (!hits?.length) return linkedIdentify(...args);
                    if (hits.every(hit => hit.geometry)) return hits;
                    const linked = await linkedIdentify(...args);
                    return hits.map(hit => {
                        if (hit.geometry) return hit;
                        try {
                            const attrs = Object.entries(JSON.parse(hit.attributeText));
                            const matches = linked.filter(f => {
                                const values = JSON.parse(f.attributeText);
                                return attrs.length && attrs.every(([k,v]) =>
                                    Object.hasOwn(values,k) && String(values[k]) === String(v));
                            });
                            return matches.length === 1 ? {...hit,geometry:matches[0].geometry} : hit;
                        } catch { return hit; }
                    });
                };
            }
            if (type === 'WMTS' && attachWmtsIdentify(provider,config)) entry.query = provider;
            if (local && !catalog) entry.removeTreeNode = window.LayerManager?.registerLocalTile?.(
                'local_tile_' + (++localTileSequence), layer || url.split('/{z}')[0] || url, type === 'LOCAL_MVT',
                show => { if (!show) clearLayerSelection(entry.imagery); entry.imagery.show = show; viewer.scene.requestRender(); },
                () => entry.imagery
            );
        }
        layers.push(entry);
        if (catalog) {
            viewer.scene.requestRender();
            const toggle = show => {
                if (!show) clearLayerSelection(entry.imagery || entry.source);
                if (entry.source) entry.source.show = show;
                if (entry.imagery) entry.imagery.show = show;
                viewer.scene.requestRender();
            };
            toggle.getOrderImagery = () => entry.imagery;
            toggle.getOrderDataSource = () => entry.source;
            return toggle;
        }
        const row = document.createElement('p');
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = '제거';
        remove.onclick = () => {
            clearLayerSelection(entry.imagery || entry.source);
            layers.splice(layers.indexOf(entry), 1);
            if (entry.source) viewer.dataSources.remove(entry.source, true);
            if (entry.imagery) viewer.imageryLayers.remove(entry.imagery, true);
            entry.removeTreeNode?.();
            row.remove();
            viewer.scene.requestRender();
        };
        row.append(document.createTextNode((layer || (local ? url : 'XYZ')) + ' · ' + type + ' '), remove);
        list.append(row);
        viewer.scene.requestRender();
    }

    async function queryAt(entry, wmsFeatures, position) {
        if (entry.query) {
            const results = (await wmsFeatures).filter(feature => feature.imageryLayer === entry.imagery);
            if (results.length) return results.map(feature => feature.attributeText || feature.name || '');
        }
        if (!entry.queryUrl || !position) return [];
        const lon = C.Math.toDegrees(position.longitude), lat = C.Math.toDegrees(position.latitude);
        const d = 0.0002;
        const response = await fetch(serviceUrl(entry.queryUrl, {
            service: 'WFS', version: '1.0.0', request: 'GetFeature', typeName: entry.queryLayer || entry.layer,
            maxFeatures: 10, bbox: [lon - d, lat - d, lon + d, lat + d, 'EPSG:4326'].join(',')
        }), { signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error('WFS HTTP ' + response.status);
        const raw = await response.text();
        if (raw.trim().startsWith('{')) return JSON.parse(raw).features.map(feature => feature.properties);
        const xml = new DOMParser().parseFromString(raw, 'application/xml');
        if (['parsererror', 'ExceptionReport', 'ServiceExceptionReport'].includes(xml.documentElement.localName)) {
            throw new Error('WFS 속성 응답을 읽을 수 없습니다.');
        }
        return Array.from(xml.getElementsByTagNameNS('*', 'featureMember')).map(member =>
            Object.fromEntries(Array.from(member.firstElementChild?.children || [])
                .filter(field => field.children.length === 0).map(field => [field.localName, field.textContent])));
    }

    function show() {
        if (!panel) {
            panel = document.createElement('dialog');
            panel.style.cssText = 'position:fixed;top:90px;margin:0 auto;max-height:75vh;overflow:auto;z-index:1600;color:white;background:#202832;padding:16px;border:1px solid #64748b';
            panel.innerHTML = `<form>
                <strong>지도 서비스 · 속성 조회</strong> <button type="button" data-close>닫기</button>
                <p><label>서비스 <select name="type"><option>WMS</option><option>WMTS</option><option>WFS</option><option>XYZ</option><option value="LOCAL_RASTER">로컬 래스터 타일</option><option value="LOCAL_MVT">로컬 벡터 타일 (MVT)</option></select></label></p>
                <p><label>주소 또는 경로 <input name="url" required placeholder="폴더/{z}/{x}/{y}.png"></label></p>
                <p data-local hidden>로컬 타일은 D:/map/tiledata 아래의 상대 경로를 입력하세요. TMS이면 {y} 대신 {reverseY}를 사용합니다.</p>
                <p data-local hidden><label>최대 확대 단계 <input type="number" min="0" max="30" name="maxZoom" placeholder="22"></label></p>
                <p data-mvt hidden><label>MVT 내부 레이어 (선택) <input name="sourceLayer"></label></p>
                <p><label>레이어 이름 <input name="layer"></label></p>
                <p><label>SLD 주소 또는 상대 경로 <input name="sld" placeholder="MVT: styles/layer.sld"></label></p>
                <p><label>WMTS 행렬 세트 <input name="matrix" placeholder="GoogleMapsCompatible"></label></p>
                <p><label>속성 조회용 WFS 주소 <input name="queryUrl"></label></p>
                <p><label>속성 조회용 WFS 레이어 <input name="queryLayer"></label></p>
                <button>레이어 추가</button> <label><input type="checkbox" data-inspect> 지도 클릭으로 속성 조회</label>
            </form><div data-layers></div><pre data-output role="status" style="white-space:pre-wrap;max-width:480px"></pre>`;
            document.body.append(panel);
            form = panel.querySelector('form');
            form.elements.type.addEventListener('change', () => {
                const type = form.elements.type.value;
                panel.querySelectorAll('[data-local]').forEach(el => { el.hidden = !type.startsWith('LOCAL_'); });
                panel.querySelector('[data-mvt]').hidden = type !== 'LOCAL_MVT';
            });
            list = panel.querySelector('[data-layers]');
            output = panel.querySelector('[data-output]');
            inspect = panel.querySelector('[data-inspect]');
            panel.querySelector('[data-close]').onclick = () => panel.close();
            form.onsubmit = async event => {
                event.preventDefault();
                const button = event.submitter;
                if (button) button.disabled = true;
                try {
                    const config = Object.fromEntries(Array.from(new FormData(form), ([key, value]) => [key, value.trim()]));
                    await addLayer(config);
                    if (config.type === 'LOCAL_MVT') inspect.checked = true;
                    output.textContent = '레이어를 추가했습니다.';
                } catch (error) { output.textContent = error.message; }
                finally { if (button) button.disabled = false; }
            };
        }
        if (!panel.open) panel.show();
    }

    const handler = new C.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction(async event => {
        const dataSocket = window.MapDataSocketDialog;
        const hasWfs = layers.some(entry => entry.source?.show);
        const entity = (hasWfs || dataSocket?.hasMarkers()) ? viewer.scene.pick(event.position)?.id : undefined;
        if (dataSocket?.ownsEntity(entity)) return;
        const legacyInspect = Boolean(inspect?.checked && panel?.open);
        const queryEntries = new Map(layers.filter(entry => entry.query && entry.imagery?.show && entry.imagery.alpha !== 0)
            .map(entry => [entry.imagery,entry]));
        if (!legacyInspect && !queryEntries.size && !hasWfs) return;
        const version = ++revision;
        clearSelection();
        const wfsEntry = entity && wfsEntities.get(entity);
        if (wfsEntry?.source.show && layers.includes(wfsEntry)) {
            selectedLayer = wfsEntry.source;
            highlightEntity(entity);
            const values = entity.properties?.getValue(viewer.clock.currentTime) || {};
            window.MapPropertiesDock?.show([{name:entity.name,displayName:wfsEntry.displayName || wfsEntry.layer,
                attributeText:JSON.stringify(values)}]);
            return;
        }
        const ray = viewer.camera.getPickRay(event.position);
        if (!ray) {
            if (queryEntries.size || hasWfs) window.MapPropertiesDock?.show([]);
            return;
        }
        const world = viewer.scene.globe.pick(ray, viewer.scene);
        const point = world && C.Cartographic.fromCartesian(world);
        const collection = viewer.imageryLayers;
        const hasCoveragePick = typeof collection.pickImageryLayers === 'function';
        const eligibleLayers = () => {
            const covered = point && hasCoveragePick ? collection.pickImageryLayers(ray,viewer.scene) || [] : [];
            const visible = [...new Set(covered)].filter(layer => layer.show && layer.alpha !== 0 && collection.contains(layer))
                .sort((a,b) => collection.indexOf(b)-collection.indexOf(a));
            // Vector tiles are transparent between objects. An upper raster is not a query fallback.
            const raster = visible.findIndex(layer => queryEntries.get(layer)?.type !== 'LOCAL_MVT');
            return new Set(raster < 0 ? visible : visible.slice(0,raster+1));
        };
        const eligible = eligibleLayers();
        const picked = legacyInspect ? new Set(viewer.scene.drillPick(event.position, 20).map(item => item.id)) : null;
        const features = await (point && queryEntries.size &&
            (!hasCoveragePick || [...eligible].some(layer => queryEntries.has(layer)))
            ? Promise.resolve().then(() => viewer.imageryLayers.pickImageryLayerFeatures(ray, viewer.scene))
                .then(features => features || [], () => [])
            : Promise.resolve([]));
        if (version !== revision) return;
        const currentEligible = eligibleLayers();
        const topHits = predicate => {
            const candidates = features.filter(feature => feature.imageryLayer?.show && feature.imageryLayer.alpha !== 0 &&
                collection.contains(feature.imageryLayer) &&
                (!hasCoveragePick || currentEligible.has(feature.imageryLayer)) && predicate(feature));
            const top = candidates.reduce((best,feature) =>
                !best || collection.indexOf(feature.imageryLayer) > collection.indexOf(best)
                    ? feature.imageryLayer : best, null);
            return candidates.filter(feature => feature.imageryLayer === top);
        };
        if (queryEntries.size || hasWfs) {
            const hits = topHits(feature => queryEntries.has(feature.imageryLayer));
            if (hits[0]?.geometry) highlightGeoJson(hits[0].imageryLayer,hits[0].geometry);
            else highlight(hits[0]);
            window.MapPropertiesDock?.show(hits.map(feature => ({
                name:feature.name,attributeText:feature.attributeText,
                displayName:queryEntries.get(feature.imageryLayer).displayName ||
                    queryEntries.get(feature.imageryLayer).layer
            })));
        }
        if (!legacyInspect) return;
        output.textContent = '속성 조회 중…';
        const hits = topHits(feature => layers.some(entry => entry.imagery === feature.imageryLayer));
        const topLayer = hits[0]?.imageryLayer || (hasCoveragePick ? [...currentEligible][0] : null);
        const entries = topLayer ? layers.filter(entry => entry.imagery === topLayer) :
            [...layers].filter(entry => entry.entities ? entry.source?.show :
                entry.queryUrl && entry.imagery?.show && collection.contains(entry.imagery))
                .sort((a,b) => {
                    if (a.entities && b.entities) {
                        const rank = entry => [...picked].findIndex(entity => entry.entities.has(entity));
                        return (rank(a)+1 || Infinity) - (rank(b)+1 || Infinity);
                    }
                    if (a.entities || b.entities) return a.entities ? -1 : 1;
                    return collection.indexOf(b.imagery)-collection.indexOf(a.imagery);
                });
        let result = '';
        for (const entry of entries) {
            try {
                const values = entry.entities
                    ? [...picked].filter(entity => entry.entities.has(entity))
                        .map(entity => entity.properties?.getValue(viewer.clock.currentTime) || {})
                    : await queryAt(entry, hits, point);
                if (version !== revision) return;
                if (!values.length) continue;
                result = [entry.layer || entry.type, ...values.map(value =>
                    typeof value === 'string' ? value : JSON.stringify(value, null, 2))].join('\n');
                break;
            } catch (error) { result = entry.layer + ' · 조회 실패: ' + error.message; break; }
        }
        if (version === revision) output.textContent = result || '조회된 속성이 없습니다.';
    }, C.ScreenSpaceEventType.LEFT_CLICK);
    window.OgcLayers = { show, addCatalogLayer: config => addLayer(config,true) };
})();
