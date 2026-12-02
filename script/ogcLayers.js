// MapServer/MapCache layers and opt-in attribute inspection.
(() => {
    const C = window.Cesium;
    const viewer = window.CesiumViewer;
    if (!C || !viewer) return;
    const layers = [];
    let panel, form, output, list, inspect, revision = 0;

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
        if (!url || (type !== 'XYZ' && !layer)) throw new Error('서비스 주소와 레이어 이름을 확인하세요.');
        serviceUrl(url, {});
        const entry = { ...config };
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
                }) : new C.UrlTemplateImageryProvider({
                    url: url.trim(), enablePickFeatures: false, maximumLevel: 22
                });
            entry.imagery = viewer.imageryLayers.addImageryProvider(provider);
            if (type === 'WMS') entry.query = provider;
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
            row.remove();
            viewer.scene.requestRender();
        };
        row.append(document.createTextNode((layer || 'XYZ') + ' · ' + type + ' '), remove);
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
                <p><label>서비스 <select name="type"><option>WMS</option><option>WMTS</option><option>WFS</option><option>XYZ</option></select></label></p>
                <p><label>서비스 주소 <input name="url" required placeholder="XYZ는 {z}/{x}/{y} 포함"></label></p>
                <p><label>레이어 이름 <input name="layer"></label></p>
                <p><label>WMS SLD URL <input name="sld"></label></p>
                <p><label>WMTS 행렬 세트 <input name="matrix" placeholder="GoogleMapsCompatible"></label></p>
                <p><label>속성 조회용 WFS 주소 <input name="queryUrl"></label></p>
                <p><label>속성 조회용 WFS 레이어 <input name="queryLayer"></label></p>
                <button>레이어 추가</button> <label><input type="checkbox" data-inspect> 지도 클릭으로 속성 조회</label>
            </form><div data-layers></div><pre data-output role="status" style="white-space:pre-wrap;max-width:480px"></pre>`;
            document.body.append(panel);
            form = panel.querySelector('form');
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
