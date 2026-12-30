(() => {
    let tileType;
    const schema = `syntax = "proto2";
        message Tile {
            message Feature {
                repeated uint32 tags = 2 [packed=true]; optional uint32 type = 3;
                repeated uint32 geometry = 4 [packed=true];
            }
            message Value {
                optional string stringValue = 1; optional float floatValue = 2; optional double doubleValue = 3;
                optional int64 intValue = 4; optional uint64 uintValue = 5; optional sint64 sintValue = 6;
                optional bool boolValue = 7;
            }
            message Layer {
                required string name = 1; repeated Feature features = 2;
                repeated string keys = 3; repeated Value values = 4;
                optional uint32 extent = 5 [default=4096];
            }
            repeated Layer layers = 3;
        }`;

    const children = (el, name) => Array.from(el?.children || []).filter(x => x.localName === name);
    const child = (el, name) => children(el, name)[0];
    const text = (el, name) => child(el, name)?.textContent.trim();

    function compileFilter(node, depth = 0) {
        if (!node || depth > 12) throw new Error('SLD 필터 구조를 확인하세요.');
        const op = node.localName;
        if (op === 'And' || op === 'Or') {
            const args = Array.from(node.children, el => compileFilter(el, depth+1));
            if (args.length < 2) throw new Error('SLD 논리 필터에는 조건이 2개 이상 필요합니다.');
            return op === 'And' ? props => args.every(fn => fn(props)) : props => args.some(fn => fn(props));
        }
        const key = text(node, 'PropertyName') ?? text(node, 'ValueReference');
        const value = text(node, 'Literal');
        if (!key || value == null) throw new Error('SLD 필터의 속성명과 값을 확인하세요.');
        if (op === 'PropertyIsEqualTo') return props => Object.hasOwn(props,key) && String(props[key]) === value;
        if (op === 'PropertyIsGreaterThanOrEqualTo' && value !== '' && Number.isFinite(Number(value))) {
            const min = Number(value);
            return props => Object.hasOwn(props,key) && props[key] != null &&
                String(props[key]).trim() !== '' && Number.isFinite(Number(props[key])) && Number(props[key]) >= min;
        }
        throw new Error('지원하지 않는 SLD 필터: '+op);
    }

    function parseSld(xml, layerNames = []) {
        const doc = new DOMParser().parseFromString(xml, 'application/xml');
        if (doc.doctype || doc.querySelector('parsererror') || doc.documentElement.localName !== 'StyledLayerDescriptor')
            throw new Error('SLD XML 형식을 확인하세요.');
        const parameter = (el, name) => Array.from(el?.children || []).find(e =>
            ['CssParameter', 'SvgParameter'].includes(e.localName) && e.getAttribute('name') === name)?.textContent.trim();
        const limit = (value, fallback, max = 1) => value == null || !Number.isFinite(Number(value)) ? fallback : Math.max(0, Math.min(max, Number(value)));
        const expectedNames = layerNames.filter(Boolean).map(name=>name.toLowerCase());
        const namedLayers = Array.from(doc.getElementsByTagNameNS('*','NamedLayer'));
        const selected = namedLayers.find(layer => expectedNames.includes(text(layer,'Name')?.toLowerCase()));
        if (expectedNames.length && namedLayers.length > 1 && !selected)
            throw new Error('SLD에서 해당 레이어의 이름을 찾지 못했습니다.');
        const rules = Array.from((selected || doc).getElementsByTagNameNS('*', 'Rule')).map(rule => {
            const filter = child(rule, 'Filter')?.firstElementChild;
            const matches = filter ? compileFilter(filter) : null;
            if (child(rule, 'ElseFilter')) throw new Error('현재 SLD ElseFilter는 지원하지 않습니다.');
            const paints = Array.from(rule.children).flatMap(el => {
                const type = { PointSymbolizer:1, LineSymbolizer:2, PolygonSymbolizer:3 }[el.localName];
                if (!type) return [];
                const graphic = child(el, 'Graphic'), mark = child(graphic, 'Mark');
                const external = type === 1 && child(graphic,'ExternalGraphic');
                const resource = external ? child(external,'OnlineResource') : null;
                const iconHref = resource?.getAttributeNS('http://www.w3.org/1999/xlink','href') ||
                    resource?.getAttribute('href') || '';
                if (type === 1 && !external && ![undefined, 'circle'].includes(text(mark,'WellKnownName')))
                    throw new Error('현재 SLD 점 스타일은 원형 마크만 지원합니다.');
                const fill = child(mark || el, 'Fill'), stroke = child(mark || el, 'Stroke');
                return [{
                    type, fill: fill ? parameter(fill, 'fill') || '#808080' : null,
                    fillAlpha: limit(parameter(fill,'fill-opacity'),1),
                    stroke: stroke ? parameter(stroke,'stroke') || '#000000' : null,
                    strokeAlpha: limit(parameter(stroke,'stroke-opacity'),1),
                    width: limit(parameter(stroke,'stroke-width'),1,64),
                    radius: limit(text(graphic,'Size'),6,64)/2,
                    iconHref: /^image\/png$/i.test(text(external,'Format') || 'image/png') ? iconHref : '',
                    iconSize: text(graphic,'Size') == null ? null : limit(text(graphic,'Size'),16,128),
                    iconAlpha: limit(text(graphic,'Opacity'),1),
                    dash: (parameter(stroke,'stroke-dasharray') || '').split(/[ ,]+/).map(Number)
                        .filter(n => Number.isFinite(n) && n > 0)
                }];
            });
            return {matches,paints,min: Number(text(rule,'MinScaleDenominator') || 0),
                max: Number(text(rule,'MaxScaleDenominator') || Infinity)};
        });
        if (!rules.some(r => r.paints.length)) throw new Error('SLD에서 지원하는 점·선·면 스타일을 찾지 못했습니다.');
        return rules;
    }

    async function loadIcons(rules, address) {
        const base = new URL(address,location.href), cache = new Map();
        const urlFor = href => {
            const normalized = href.replace(/\\/g,'/');
            const windows = /^[A-Z]:\/map\/(styles|tiledata)\/(.+)$/i.exec(normalized);
            const url = windows
                ? new URL((windows[1].toLowerCase() === 'styles' ? '/tile-styles/' : '/tiledata/') +
                    windows[2].split('/').map(encodeURIComponent).join('/'),base.origin)
                : new URL(normalized,base);
            if (url.origin !== base.origin || !/\.png$/i.test(url.pathname)) throw Error('Unsupported PNG URL');
            return url.href;
        };
        const read = async url => {
            const response = await fetch(url,{signal:AbortSignal.timeout(7000)});
            if (!response.ok) throw Error('PNG HTTP ' + response.status);
            const bytes = await response.arrayBuffer();
            const header = new DataView(bytes);
            if (bytes.byteLength < 24 || bytes.byteLength > 2_000_000 || header.getUint32(0) !== 0x89504e47 ||
                header.getUint32(16) > 512 || header.getUint32(20) > 512) throw Error('Unsupported PNG');
            return createImageBitmap(new Blob([bytes],{type:'image/png'}));
        };
        const paints = rules.flatMap(rule => rule.paints).filter(paint => paint.iconHref);
        await Promise.all(paints.map(async paint => {
            try {
                const url = urlFor(paint.iconHref);
                if (!cache.has(url)) {
                    if (cache.size >= 128) throw Error('Too many SLD symbols');
                    cache.set(url,read(url));
                }
                paint.icon = await cache.get(url);
            } catch {
                paint.fill ||= '#e9f7ff';
            }
        }));
    }

    function attributes(layer, feature) {
        const props = Object.create(null);
        for (let i=0; i+1 < feature.tags.length; i+=2) {
            const key = layer.keys[feature.tags[i]], value = layer.values[feature.tags[i+1]];
            if (key == null || !value) continue;
            const v = Object.values(value)[0];
            props[key] = typeof v === 'object' && v !== null ? v.toString() : v;
        }
        return props;
    }

    function drawFeature(ctx, feature, scale, paint, offsetX, offsetY) {
        if (![1, 2, 3].includes(feature.type)) return;
        const values = feature.geometry;
        const signed = n => (n >>> 1) ^ -(n & 1);
        let i = 0, x = 0, y = 0;
        const shape = new Path2D();
        const points = [];
        const paths = [];
        while (i < values.length) {
            const word = values[i++], cmd = word & 7, count = word >>> 3;
            if (!count) return;
            if (cmd === 7 && feature.type === 3 && count === 1) { shape.closePath(); continue; }
            if (![1, 2].includes(cmd) || i + 2 * count > values.length) return;
            for (let k = 0; k < count; k++) {
                x += signed(values[i++]); y += signed(values[i++]);
                const px = x * scale - offsetX, py = y * scale - offsetY;
                if (cmd === 1) paths.push([]);
                paths.at(-1)?.push([px,py]);
                if (feature.type === 1) {
                    if (paint.icon) points.push([px,py]);
                    else {
                        shape.moveTo(px + paint.radius, py);
                        shape.arc(px, py, paint.radius, 0, Math.PI * 2);
                    }
                } else if (cmd === 1) shape.moveTo(px, py);
                else shape.lineTo(px, py);
            }
        }
        ctx.save();
        if (paint.icon) {
            const h = paint.iconSize ?? paint.icon.height;
            const w = h * paint.icon.width / paint.icon.height;
            ctx.globalAlpha = paint.iconAlpha;
            if (h > 0 && paint.iconAlpha > 0) for (const [px,py] of points) {
                shape.rect(px-w/2,py-h/2,w,h);
                ctx.drawImage(paint.icon,px-w/2,py-h/2,w,h);
            }
            ctx.restore();
            return {shape,paths,iconWidth:w,iconHeight:h};
        }
        if (feature.type !== 2 && paint.fill && paint.fillAlpha > 0) {
            ctx.fillStyle = paint.fill;
            ctx.globalAlpha = paint.fillAlpha;
            ctx.fill(shape,'evenodd');
        }
        if (paint.stroke && paint.width > 0 && paint.strokeAlpha > 0) {
            ctx.strokeStyle = paint.stroke;
            ctx.globalAlpha = paint.strokeAlpha;
            ctx.lineWidth = paint.width;
            ctx.setLineDash(paint.dash);
            ctx.stroke(shape);
        }
        ctx.restore();
        return {shape,paths};
    }

    async function drawTile(buffer, style, denominator, zoomFactor, offsetX, offsetY) {
        let bytes = new Uint8Array(buffer);
        if (bytes[0] === 31 && bytes[1] === 139) {
            const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
            bytes = new Uint8Array(await new Response(stream).arrayBuffer());
        }
        if (bytes.byteLength > 8 * 1024 * 1024) throw new Error('벡터 타일 용량이 너무 큽니다.');
        tileType ||= window.protobuf.parse(schema).root.lookupType('Tile');
        const tile = tileType.decode(bytes);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 256;
        const ctx = canvas.getContext('2d');
        ctx.strokeStyle = style.stroke;
        ctx.fillStyle = style.fill;
        ctx.lineWidth = 1.5;
        ctx.lineJoin = 'round';
        const objects = [];
        const requestedNames = [style.sourceLayer,style.alternateSourceLayer].filter(Boolean);
        const selectedName = requestedNames.find(name => tile.layers.some(layer => layer.name.toLowerCase() === name.toLowerCase()));
        for (const layer of tile.layers) {
            if (requestedNames.length && (!selectedName || layer.name.toLowerCase() !== selectedName.toLowerCase())) continue;
            if (!layer.extent) continue;
            for (const feature of layer.features) {
                const properties = attributes(layer, feature);
                const paints = style.rules ? style.rules
                    .filter(r => denominator >= r.min && denominator < r.max &&
                        (!r.matches || r.matches(properties)))
                    .flatMap(r => r.paints.filter(p => p.type === feature.type))
                    : [{stroke:style.stroke, fill:style.fill, width:1.5, radius:3, fillAlpha:1, strokeAlpha:1, dash:[]}];
                for (const paint of paints) {
                    const drawing = drawFeature(ctx,feature,256*zoomFactor/layer.extent,paint,offsetX,offsetY);
                    if (drawing) objects.push({...drawing, paint, type:feature.type, properties, layer:layer.name});
                }
            }
        }
        return {canvas, objects, ctx};
    }

    function createProvider(C, url, nativeMaximumLevel, style) {
        if (!window.protobuf) throw new Error('벡터 타일 해석 모듈을 불러오지 못했습니다.');
        const tilingScheme = new C.WebMercatorTilingScheme();
        const blank = document.createElement('canvas');
        blank.width = blank.height = 256;
        const cache = new Map();
        const sourceCache = new Map();
        const usesIcons = style.rules?.some(rule => rule.paints.some(paint=>paint.iconHref));
        const maximumLevel = usesIcons ? Math.max(nativeMaximumLevel,22) : nativeMaximumLevel;
        function requestImage(x, y, level, request) {
                const sourceLevel = Math.min(nativeMaximumLevel,level);
                const factor = 2 ** (level-sourceLevel), sourceX = Math.floor(x/factor), sourceY = Math.floor(y/factor);
                const address = url.replaceAll('{z}', sourceLevel).replaceAll('{x}', sourceX)
                    .replaceAll('{y}', sourceY).replaceAll('{reverseY}', tilingScheme.getNumberOfYTilesAtLevel(sourceLevel) - sourceY - 1);
                let result = sourceCache.get(address);
                if (!result) {
                    result = new C.Resource({ url: address, request }).fetchArrayBuffer();
                    if (result && factor > 1) {
                        sourceCache.set(address,result);
                        result.catch(() => {if(sourceCache.get(address) === result)sourceCache.delete(address);});
                        if (sourceCache.size > 32) sourceCache.delete(sourceCache.keys().next().value);
                    }
                }
                return result?.then(async buffer => {
                    const denominator = (2 * Math.PI * tilingScheme.ellipsoid.maximumRadius) / (256 * 2 ** level * 0.00028);
                    const tile = await drawTile(buffer, style, denominator,factor,(x%factor)*256,(y%factor)*256);
                    const key = `${level}/${x}/${y}`;
                    cache.delete(key);
                    cache.set(key,tile);
                    if (cache.size > 64) cache.delete(cache.keys().next().value);
                    return tile.canvas;
                }, error => {
                    if (error.statusCode === 404) return blank;
                    throw error;
                });
        }
        return {
            tilingScheme, rectangle: tilingScheme.rectangle,
            tileWidth: 256, tileHeight: 256, minimumLevel: 0, maximumLevel,
            hasAlphaChannel: true, errorEvent: new C.Event(),
            requestImage,
            async pickFeatures(x,y,level,longitude,latitude) {
                const key = `${level}/${x}/${y}`;
                let tile = cache.get(key);
                if (!tile) {
                    // Cesium may keep a GPU tile after WebCOP's smaller hit-test cache evicts it.
                    try { await requestImage(x,y,level); } catch { return []; }
                    tile = cache.get(key);
                }
                if (!tile) return [];
                cache.delete(key);
                cache.set(key,tile);
                const point = tilingScheme.projection.project(new C.Cartographic(longitude, latitude));
                const rect = tilingScheme.tileXYToNativeRectangle(x,y,level);
                const px = 256 * (point.x - rect.west) / (rect.east - rect.west);
                const py = 256 * (rect.north - point.y) / (rect.north - rect.south);
                const results = [];
                const seen = new Set();
                for (const item of tile.objects.slice().reverse()) {
                    if (seen.has(item.properties)) continue;
                    tile.ctx.lineWidth = Math.max(item.paint.width,8);
                    const area = item.paint.icon || (item.type !== 2 && item.paint.fill && item.paint.fillAlpha > 0);
                    const stroke = item.paint.stroke && item.paint.width > 0 && item.paint.strokeAlpha > 0;
                    if (!(area && tile.ctx.isPointInPath(item.shape,px,py,'evenodd')) &&
                        !(stroke && tile.ctx.isPointInStroke(item.shape,px,py))) continue;
                    const info = new C.ImageryLayerFeatureInfo();
                    info.name = item.layer;
                    info.position = new C.Cartographic(longitude,latitude);
                    info.attributeText = JSON.stringify(item.properties,null,2);
                    info.selectionGeometry = () => ({
                        type:item.type, iconWidth:item.iconWidth, iconHeight:item.iconHeight, radius:item.paint.radius,
                        parts:item.paths.map(path => path.map(([u,v]) =>
                            tilingScheme.projection.unproject(new C.Cartesian3(
                                rect.west + u/256*(rect.east-rect.west),
                                rect.north - v/256*(rect.north-rect.south),0))))
                    });
                    results.push(info);
                    seen.add(item.properties);
                    if (results.length >= 10) break;
                }
                return results;
            }
        };
    }

    window.LocalVectorTiles = { createProvider, parseSld, loadIcons };
})();
