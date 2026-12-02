(() => {
    // GeoDC Coord.cpp: conformal stereographic plane, nautical miles.
    const radians = Math.PI / 180;
    const radius = 3430.619;
    const offset = [92.63483995, -0.94031217];
    const conformal = lat => {
        const s = Math.sin(lat), q = s * s;
        return Math.asin(Math.max(-1, Math.min(1, s * (0.99327733 + q * (0.00666251 + q * (0.00005959 + q * 0.00000056))))));
    };
    const center = conformal(37 * radians);
    const sn = Math.sin(center), cs = Math.cos(center);
    function project({longitude, latitude}) {
        const p = conformal(latitude * radians), l = (longitude - 127) * radians;
        const k = 2 * radius / (1 + Math.sin(p) * sn + Math.cos(p) * cs * Math.cos(l));
        const pair = [offset[0] + k * Math.cos(p) * Math.sin(l), offset[1] + k * (Math.sin(p) * cs - Math.cos(p) * sn * Math.cos(l))];
        if (!pair.every(Number.isFinite)) throw new Error('GeoDC 좌표로 변환할 수 없습니다.');
        return pair;
    }
    function unproject([x,y]) {
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('GeoDC 좌표가 올바르지 않습니다.');
        x -= offset[0]; y -= offset[1];
        const f = 4 * radius ** 2 - x ** 2 - y ** 2;
        const p = Math.asin(Math.max(-1, Math.min(1, (4 * radius * y * cs + f * sn) / (4 * radius ** 2 + x ** 2 + y ** 2))));
        const lon = 127 + Math.atan2(4 * radius * x, f * cs - 4 * radius * y * sn) / radians;
        let low = -Math.PI / 2, high = Math.PI / 2;
        for (let i = 0; i < 48; i++) {
            const mid = (low + high) / 2;
            if (conformal(mid) < p) low = mid; else high = mid;
        }
        return {longitude: ((lon + 540) % 360) - 180, latitude: (low + high) / (2 * radians)};
    }
    function colorref(color, fallback) {
        const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color || fallback);
        return parseInt(match[3] + match[2] + match[1], 16);
    }
    function css(value) {
        const n = Number(value) >>> 0;
        return '#' + [n & 255, n >> 8 & 255, n >> 16 & 255].map(v => v.toString(16).padStart(2,'0')).join('');
    }
    function encode(records, group) {
        const xml = document.implementation.createDocument(null, 'ovd');
        function append(parent, tag, attributes) {
            const node = xml.createElement(tag);
            for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
            parent.appendChild(node);
            return node;
        }
        const root = xml.documentElement;
        for (const [key, value] of Object.entries({format:'C4IMap-XMLControl',version:1,coordinates:'GeoDC-world',active:1})) root.setAttribute(key,value);
        const layer = append(root,'ovi',{gid:1,nm:group || 'WebCOP',sh:1});
        const alpha = percent => Math.round(Math.max(0, Math.min(100, percent)) * 2.55);
        records.forEach(({geometry:g, style, name}, index) => {
            const s = style || {};
            let type, points;
            if (g.polygon?.length >= 3) { type = 8; points = g.polygon; }
            else if (g.polyline?.length >= 2) { type = 19; points = g.polyline; }
            else if (g.rectangle) {
                const {west,south,east,north} = g.rectangle;
                type = 3; points = [{ longitude:west,latitude:north }, { longitude:east,latitude:south }];
            } else throw new Error(name + ' 도형은 C4IMap XML로 변환할 수 없습니다. JSON으로 저장하세요.');
            const pairs = points.map(project);
            const [[x1,y1],[x2,y2]] = pairs;
            const obj = append(layer,'ovs',{oid:index+1,gid:1,type,group:group ? 1 : 0,nm:{3:'RECT',8:'POLYGON',19:'POLYLINE'}[type]});
            append(obj,'geo',{x1,y1,x2,y2,pt:pairs.map(p=>p.join(',')).join('|'),vertices:type===3?0:1,ct:0,flipX:0,flipY:0});
            append(obj,'lp',{lc:colorref(s.lineColor,'#ffffff'),lw:s.lineWidth || 2,alpha:alpha(s.lineOpacity ?? 100),enabled:s.lineType==='none'?0:1,cap:0,lj:0,la:0,stripe:0});
            append(obj,'fp',{fc:colorref(s.fillColor,'#00bfff'),ft:1,alpha:alpha(s.fillOpacity ?? 35),enabled:type===19||s.fillType==='none'?0:1});
            append(obj,'hb',{hs:0,fg:16777215});
            append(obj,'lgb',{lgm:0,bp:31,ic:16777215});
            append(obj,'lcs',{cs:0}); append(obj,'lce',{cs:0}); append(obj,'ds',{ds:0}); append(obj,'srt',{rot:0});
            append(obj,'tp',{tx:'',fn:'맑은 고딕',fs:24,tc:0,style:0,ha:0,va:0,lineInterval:170,vertical:0,rightToLeft:0,autoTextBox:0});
            append(obj,'image',{src:''});
        });
        return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(xml);
    }
    function decode(content) {
        if (/<!DOCTYPE/i.test(content)) throw new Error('DOCTYPE이 포함된 XML은 읽을 수 없습니다.');
        const xml = new DOMParser().parseFromString(content,'application/xml');
        const root = xml.documentElement;
        if (root.tagName !== 'ovd' || root.getAttribute('format') !== 'C4IMap-XMLControl' ||
            root.getAttribute('version') !== '1' || root.getAttribute('coordinates') !== 'GeoDC-world') {
            throw new Error('C4IMap-XMLControl v1 GeoDC-world XML을 선택하세요.');
        }
        const objects = [];
        for (const layer of root.children) {
            if (layer.tagName !== 'ovi') continue;
            for (const obj of layer.children) {
                if (obj.tagName !== 'ovs') continue;
                const type = Number(obj.getAttribute('type'));
                const g = obj.querySelector('geo');
                const num = (node,key,fallback) => {
                    const raw = node?.getAttribute(key);
                    return raw?.trim() && Number.isFinite(Number(raw)) ? Number(raw) : fallback;
                };
                const corners = () => [1,2].map(i => [num(g,'x'+i,NaN),num(g,'y'+i,NaN)]);
                const vertices = g?.getAttribute('pt');
                const pairs = g?.getAttribute('vertices') !== '0' && vertices
                    ? vertices.split('|').map(p => p.split(',').map(value => value.trim() ? Number(value) : NaN))
                    : corners();
                let geometry, drawingType;
                if (type === 3) {
                    const [[x1,y1],[x2,y2]] = corners();
                    geometry = { polygon:[[x1,y1],[x2,y1],[x2,y2],[x1,y2]].map(unproject) };
                    drawingType = 'polygon';
                } else if ([1,2,16,19,8,9,20].includes(type)) {
                    const polygon = [8,9,20].includes(type);
                    if (pairs.length < (polygon ? 3 : 2) || pairs.some(pair => pair.length !== 2)) throw new Error('도형 좌표 개수가 올바르지 않습니다.');
                    drawingType = polygon ? 'polygon' : 'polyline';
                    geometry = { [drawingType]:pairs.map(unproject) };
                } else throw new Error('지원하지 않는 C4IMap 도형 유형입니다 (' + type + ').');
                const lp = obj.querySelector('lp'), fp = obj.querySelector('fp');
                const style = {
                    lineType:num(lp,'enabled',1) ? 'solid' : 'none', lineColor:css(num(lp,'lc',16777215)),
                    lineOpacity:num(lp,'alpha',255) * 100 / 255, lineWidth:num(lp,'lw',2),
                    fillType:num(fp,'enabled',0) ? 'solid' : 'none', fillColor:css(num(fp,'fc',0)),
                    fillOpacity:num(fp,'alpha',255) * 100 / 255
                };
                objects.push({kind:'opacityDrawing', name:layer.getAttribute('nm') || 'C4IMap 도형', drawingType, geometry, style});
            }
        }
        return { objects };
    }
    window.OpacityOverlayXml = { encode, decode };
})();
