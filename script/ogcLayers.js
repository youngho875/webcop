// MapServer/MapCache layers and opt-in attribute inspection.
(() => {
    const C = window.Cesium;
    const viewer = window.CesiumViewer;
    if (!C || !viewer) return;
    const layers = [];
    let panel, form, output, list, inspect, revision = 0, localTileSequence = 0;

    function serviceUrl(base, params) {
        const url = new URL(base, location.href);
        if (!['http:', 'https:'].includes(url.protocol)) throw new Error('HTTP(S) 주소를 입력하세요.');
        for (const name of [...url.searchParams.keys()]) {
            if (Object.keys(params).some(key => key.toLowerCase() === name.toLowerCase())) url.searchParams.delete(name);
        }
        for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
        return url.href;
    }

    function wms(url, layer, sld) {
        return new C.WebMapServiceImageryProvider({
            url: serviceUrl(url, {}), layers: layer,
            parameters: { version: '1.1.1', format: 'image/png', transparent: true, ...(sld && { sld }) },
            getFeatureInfoParameters: { version: '1.1.1', feature_count: 10, ...(sld && { sld }) },
            getFeatureInfoFormats: [new C.GetFeatureInfoFormat('text', 'text/plain', response => {
                if (/<(?:\w+:)?(?:ServiceException|ExceptionReport)\b/i.test(response)) throw new Error('WMS 속성 조회가 거부되었습니다.');
                return response.trim() ? [{ attributeText: response.trim() }] : [];
            })]
        });
    }

    async function addLayer(config) {
        const { type, url, layer, sld, matrix } = config;
        const local = ['LOCAL_RASTER', 'LOCAL_MVT'].includes(type);
        if (!url || (!local && type !== 'XYZ' && !layer)) throw new Error('서비스 주소와 레이어 이름을 확인하세요.');
        let tileUrl = url;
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
        } else serviceUrl(url, {});
        const maximumLevel = config.maxZoom === '' || config.maxZoom == null ? 22 : Number(config.maxZoom);
        if (!Number.isInteger(maximumLevel) || maximumLevel < 0 || maximumLevel > 30)
            throw new Error('최대 확대 단계는 0~30 사이 정수여야 합니다.');
        const entry = { ...config };
        let rules;
        if (type === 'LOCAL_MVT' && sld) {
            const address = /^https?:\/\//i.test(sld) ? serviceUrl(sld,{}) :
                '/tiledata/' + sld.replace(/\\/g,'/').split('/').map(part => {
                    if (!part || part === '.' || part === '..' || /[:?#]/.test(part))
                        throw new Error('SLD는 타일 폴더 기준 상대 경로를 입력하세요.');
                    return encodeURIComponent(part);
                }).join('/');
            const result = await fetch(address,{signal:AbortSignal.timeout(10000)});
            if (!result.ok) throw new Error('SLD를 읽을 수 없습니다: HTTP ' + result.status);
            rules = window.LocalVectorTiles.parseSld(await result.text());
        }
        if (type === 'WFS') {
            const source = await C.GeoJsonDataSource.load(serviceUrl(url, {
                service: 'WFS', version: '2.0.0', request: 'GetFeature', typeNames: layer,
                srsName: 'EPSG:4326', outputFormat: 'geojson', count: 5000
            }), { clampToGround: true });
            source.name = layer;
            entry.source = await viewer.dataSources.add(source);
            entry.entities = new Set(source.entities.values);
        } else {
            const provider = type === 'WMS' ? wms(url, layer, sld)
                : type === 'WMTS' ? new C.WebMapTileServiceImageryProvider({
                    url: serviceUrl(url, {}), layer, style: 'default', format: 'image/png',
                    tileMatrixSetID: matrix || 'GoogleMapsCompatible', tilingScheme: new C.WebMercatorTilingScheme()
                }) : type === 'LOCAL_MVT' ? window.LocalVectorTiles.createProvider(C, tileUrl, maximumLevel, {
                    sourceLayer: config.sourceLayer, stroke: '#e9f7ff', fill: 'rgba(36,168,230,0.4)', rules
                }) : new C.UrlTemplateImageryProvider({
                    url: tileUrl.trim(), enablePickFeatures: false, maximumLevel
                });
            entry.imagery = viewer.imageryLayers.addImageryProvider(provider);
            if (type === 'WMS' || type === 'LOCAL_MVT') entry.query = provider;
            if (local) entry.removeTreeNode = window.LayerManager?.registerLocalTile?.(
                'local_tile_' + (++localTileSequence), layer || url.split('/{z}')[0] || url, type === 'LOCAL_MVT',
                show => { entry.imagery.show = show; viewer.scene.requestRender(); }
            );
        }
        layers.push(entry);
        const row = document.createElement('p');
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = '제거';
        remove.onclick = () => {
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
        if (!inspect?.checked || !panel.open) return;
        const version = ++revision;
        const ray = viewer.camera.getPickRay(event.position);
        if (!ray) return;
        const world = viewer.scene.globe.pick(ray, viewer.scene);
        const point = world && C.Cartographic.fromCartesian(world);
        const picked = new Set(viewer.scene.drillPick(event.position, 20).map(item => item.id));
        const wmsFeatures = point && layers.some(entry => entry.query)
            ? Promise.resolve().then(() => viewer.imageryLayers.pickImageryLayerFeatures(ray, viewer.scene))
                .then(features => features || [], () => [])
            : Promise.resolve([]);
        output.textContent = '속성 조회 중…';
        const results = await Promise.all(layers.map(async entry => {
            try {
                const features = entry.entities
                    ? [...picked].filter(entity => entry.entities.has(entity))
                        .map(entity => entity.properties?.getValue(viewer.clock.currentTime) || {})
                    : await queryAt(entry, wmsFeatures, point);
                return features.length ? [entry.layer || entry.type, ...features.map(value =>
                    typeof value === 'string' ? value : JSON.stringify(value, null, 2))].join('\n') : '';
            } catch (error) { return entry.layer + ' · 조회 실패: ' + error.message; }
        }));
        if (version === revision) output.textContent = results.filter(Boolean).join('\n\n') || '조회된 속성이 없습니다.';
    }, C.ScreenSpaceEventType.LEFT_CLICK);
    window.OgcLayers = { show };
})();
