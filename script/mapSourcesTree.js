(() => {
    const web = window;
    const component = (p, root) => {
        const clean = p.replace(/\\/g,'/').replace(/\/+$/,'');
        const prefix = new RegExp('^(?:[a-z]:)?/map/' + root + '/', 'i');
        if (prefix.test(clean)) return clean.replace(prefix,'');
        return /^(?:[a-z]:|\/)/i.test(clean) ? '' : clean;
    };
    const string = (element,key) => [...element.children].find(child => child.localName === key)?.textContent.trim() || '';
    const group = (id,name) => ({id,name,checked:false,localTileNode:true,children:[]});

    function readLayer(layer, mounts = {}) {
        const value = key => string(layer,key);
        const type = (layer.getAttribute('type') || '').toUpperCase();
        const code = value('LayerName') || layer.getAttribute('id') || '';
        const item = {
            family: layer.getAttribute('family') || '미분류',
            scale: Number(value('Scale').replace(/,/g,'')),
            category: value('Category') || '미분류',
            name: layer.getAttribute('name') || code || '이름 없음',
            code
        };
        if (['WMS','WMTS','WFS'].includes(type)) {
            const endpoint = value('Endpoint');
            if (!endpoint || !value('LayerName')) return null;
            return {...item, kind:'services', config:{type,url:endpoint,layer:code,displayName:item.name,matrix:value('TileMatrixSet'),
                serviceStyle:value('Style'),version:value('Version'),format:value('Format')}};
        }
        const vector = type === 'VECTORTILE';
        if (type === 'CIB' && !['XYZ','TMS'].includes(value('TileScheme').toUpperCase()))
            return {...item,kind:'local',branch:'CIB',config:{type:'CIB_BUILTIN'}};
        if (!vector && value('TileScheme').toUpperCase() !== 'XYZ' && value('TileScheme').toUpperCase() !== 'TMS') return null;
        const sourcePath = value('Path') || value('Endpoint');
        const tileMount = mounts[sourcePath]?.tile;
        const normalized = sourcePath.replace(/\\/g,'/');
        const template = /\/\{z\}\/.*$/.exec(normalized)?.[0] || '';
        const path = tileMount ? '__xml/' + tileMount + template : component(sourcePath,'tiledata');
        if (!path) return null;
        const row = value('TileScheme').toUpperCase() === 'TMS' ? '{reverseY}' : '{y}';
        const extension = (value('TileExtension') || value('Extensions').split(';')[0] || (vector ? 'pbf' : 'png')).replace(/^\./,'').toLowerCase();
        const url = path.includes('{z}') ? path : path + '/{z}/{x}/' + row + '.' + extension;
        const sourceStyle = value('StyleSLD');
        const tileStyle = /^[a-z]:[\\/]map[\\/]tiledata[\\/]/i.test(sourceStyle);
        const style = component(sourceStyle,tileStyle ? 'tiledata' : 'styles');
        const styleMount = mounts[sourceStyle]?.style;
        const sld = styleMount ? '/tile-styles/__xml/' + styleMount + '/' +
            encodeURIComponent(sourceStyle.replace(/\\/g,'/').split('/').at(-1)) :
            style ? (tileStyle ? '/tiledata/' : '/tile-styles/') + style.split('/').map(encodeURIComponent).join('/') : '';
        return {...item, kind:'local', branch:vector ? '벡터' : type === 'CIB' ? 'CIB' : '래스터', config:{type:vector ? 'LOCAL_MVT' : 'LOCAL_RASTER',url,layer:code,displayName:item.name,
            sourceLayer:value('LocalLayerName'),alternateSourceLayer:value('LayerName'),styleLayer:code,sld,maxZoom:value('MaxZoom'),
            cib:type === 'CIB'}};
    }

    function makeTree(source, mounts = {}) {
        const roots = {local:group('xml-local-tiles','로컬 타일'),services:group('xml-service-tiles','서버/클라이언트')};
        let sequence = 0;
        Object.values(roots).forEach(node => { node.xmlTileCatalog = true; });
        const branchAt = (parent,label) => {
            let node = parent.children.find(item => item.name === label && item.children);
            if (!node) parent.children.push(node = group('xml-source-' + (++sequence),label));
            return node;
        };
        for (const [name, families] of [['래스터',['육도','공도']],['벡터',['육도','공도','해도']],['CIB',[]]]) {
            const branch = branchAt(roots.local,name);
            families.forEach(family => branchAt(branch,family));
        }
        const seen = new Set();
        for (const row of source) {
            const item = readLayer(row,mounts);
            if (!item) continue;
            const key = JSON.stringify([item.kind,item.family,item.scale,item.code,item.config.type,item.config.url]);
            if (seen.has(key)) continue;
            seen.add(key);
            let parent = roots[item.kind];
            const scale = item.scale > 0 ? '1:' + item.scale.toLocaleString('en-US') : '축척 미지정';
            if (item.kind === 'local') parent = branchAt(parent,item.branch);
            const hierarchy = item.branch === 'CIB' ? [] : item.branch === '래스터' ? [item.family,scale] : [item.family,scale,item.category];
            for (const label of hierarchy) parent = branchAt(parent,label);
            const node = {id:'xml-source-' + (++sequence),name:item.name,checked:false,localTileNode:true,
                imageryOrderable:item.config.type !== 'WFS',
                mappingDescription:item.code};
            let visible = false, pending, toggle, builtin;
            node.getOrderImagery = () => builtin || toggle?.getOrderImagery?.();
            const applyVisibility = show => {
                toggle(show);
                web.LayerManager.syncImageryOrder();
            };
            node.setTileVisible = async show => {
                if (item.config.type === 'CIB_BUILTIN') {
                    if (show || builtin) builtin = web.mapDrawing?.cib?.(show);
                    web.LayerManager.syncImageryOrder();
                    return;
                }
                visible = show;
                if (toggle) return applyVisibility(show);
                if (!show || pending) return;
                try {
                    pending = web.OgcLayers.addCatalogLayer(item.config).catch(error => {
                        if (!item.config.sld) throw error;
                        node.mappingDescription = item.code + ' · SLD 적용 실패: ' + error.message;
                        web.LayerManager.refreshTileCatalog();
                        return web.OgcLayers.addCatalogLayer({...item.config,sld:''});
                    });
                    toggle = await pending;
                    applyVisibility(visible);
                } catch (error) {
                    node.checked = false;
                    node.mappingDescription = item.code + ' · ' + error.message;
                    web.LayerManager.refreshTileCatalog();
                } finally { pending = null; }
            };
            parent.children.push(node);
        }
        const terrainRow = source.find(row => (row.getAttribute('type') || '').toUpperCase() === 'TERRAIN');
        const terrainSource = terrainRow ? string(terrainRow,'Path') : '';
        const terrainMount = mounts[terrainSource]?.terrain;
        const terrainPath = terrainMount ? '__xml/' + terrainMount : component(terrainSource,'tiledata/terrain');
        const segments = terrainPath.replace(/(?:^|\/)layer\.json$/i,'').split('/').filter(Boolean);
        const terrainUrl = '/local-terrain/' + (segments.length ? segments.map(encodeURIComponent).join('/') + '/' : '');
        const terrain = {id:'xml-local-terrain',name:terrainRow?.getAttribute('name') || '로컬 터레인',checked:false,localTileNode:true};
        terrain.setTileVisible = async show => {
            if (!await web.WebCopOfflineMap?.setLocalTerrain?.(show,terrainUrl) && show && terrain.checked) {
                terrain.checked = false;
                terrain.mappingDescription = '로컬 터레인 layer.json을 불러오지 못했습니다.';
                web.LayerManager.refreshTileCatalog();
            }
        };
        roots.local.children.push(terrain);
        return Object.values(roots);
    }

    async function loadCatalog(url) {
        const response = await fetch(url);
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(url + ' HTTP ' + response.status);
        const doc = new DOMParser().parseFromString(await response.text(),'application/xml');
        if (doc.doctype || !['MapSources','TileSources'].includes(doc.documentElement.localName) || doc.querySelector('parsererror'))
            throw new Error(url + ': XML 형식을 확인하세요.');
        return [...doc.documentElement.children].filter(node => node.localName === 'Layer');
    }

    async function initialize() {
        try {
            const reports = await Promise.allSettled([loadCatalog('/api/tile-sources'),loadCatalog('/api/map-sources'),
                fetch('/api/tile-mounts').then(response => response.ok ? response.json() : {})]);
            const [tiles,maps,mounts] = reports.map(report => {
                if (report.status === 'fulfilled') return report.value;
                console.warn('[지도소스]',report.reason);
                return null;
            });
            if (!tiles && !maps) return;
            const service = node => ['WMS','WMTS','WFS'].includes((node.getAttribute('type') || '').toUpperCase());
            web.LayerManager.registerTileCatalog(makeTree([
                ...(tiles ?? maps ?? []).filter(node => !service(node)),
                ...(maps ?? []).filter(service)
            ],mounts || {}));
        } catch (error) { console.warn('[지도소스]',error); }
    }
    web.MapSourcesTree = { readLayer, makeTree };
    void initialize();
})();
