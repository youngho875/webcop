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

    function parseSld(xml) {
        const doc = new DOMParser().parseFromString(xml, 'application/xml');
        if (doc.doctype || doc.querySelector('parsererror') || doc.documentElement.localName !== 'StyledLayerDescriptor')
            throw new Error('SLD XML 형식을 확인하세요.');
        const parameter = (el, name) => Array.from(el?.children || []).find(e =>
            ['CssParameter', 'SvgParameter'].includes(e.localName) && e.getAttribute('name') === name)?.textContent.trim();
        const limit = (value, fallback, max = 1) => value == null || !Number.isFinite(Number(value)) ? fallback : Math.max(0, Math.min(max, Number(value)));
        const rules = Array.from(doc.getElementsByTagNameNS('*', 'Rule')).map(rule => {
            const filter = child(rule, 'Filter')?.firstElementChild;
            if (filter && filter.localName !== 'PropertyIsEqualTo')
                throw new Error('현재 SLD 필터는 PropertyIsEqualTo만 지원합니다.');
            const key = text(filter, 'PropertyName') ?? text(filter, 'ValueReference');
            const value = text(filter, 'Literal');
            if (filter && (key == null || value == null)) throw new Error('SLD 필터의 속성명과 값을 확인하세요.');
            if (child(rule, 'ElseFilter')) throw new Error('현재 SLD ElseFilter는 지원하지 않습니다.');
            const paints = Array.from(rule.children).flatMap(el => {
                const type = { PointSymbolizer:1, LineSymbolizer:2, PolygonSymbolizer:3 }[el.localName];
                if (!type) return [];
                const graphic = child(el, 'Graphic'), mark = child(graphic, 'Mark');
                // The current point renderer uses a circle mark.
                if (type === 1 && (child(graphic,'ExternalGraphic') ||
                    ![undefined, 'circle'].includes(text(mark,'WellKnownName'))))
                    throw new Error('현재 SLD 점 스타일은 원형 마크만 지원합니다.');
                const fill = child(mark || el, 'Fill'), stroke = child(mark || el, 'Stroke');
                return [{
                    type, fill: fill ? parameter(fill, 'fill') || '#808080' : null,
                    fillAlpha: limit(parameter(fill,'fill-opacity'),1),
                    stroke: stroke ? parameter(stroke,'stroke') || '#000000' : null,
                    strokeAlpha: limit(parameter(stroke,'stroke-opacity'),1),
                    width: limit(parameter(stroke,'stroke-width'),1,64),
                    radius: limit(text(graphic,'Size'),6,64)/2,
                    dash: (parameter(stroke,'stroke-dasharray') || '').split(/[ ,]+/).map(Number)
                        .filter(n => Number.isFinite(n) && n > 0)
                }];
            });
            return {key,value,paints,min: Number(text(rule,'MinScaleDenominator') || 0),
                max: Number(text(rule,'MaxScaleDenominator') || Infinity)};
        });
        if (!rules.some(r => r.paints.length)) throw new Error('SLD에서 지원하는 점·선·면 스타일을 찾지 못했습니다.');
        return rules;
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

    function drawFeature(ctx, feature, scale, paint) {
        if (![1, 2, 3].includes(feature.type)) return;
        const values = feature.geometry;
        const signed = n => (n >>> 1) ^ -(n & 1);
        let i = 0, x = 0, y = 0;
        const shape = new Path2D();
        while (i < values.length) {
            const word = values[i++], cmd = word & 7, count = word >>> 3;
            if (!count) return;
            if (cmd === 7 && feature.type === 3 && count === 1) { shape.closePath(); continue; }
            if (![1, 2].includes(cmd) || i + 2 * count > values.length) return;
            for (let k = 0; k < count; k++) {
                x += signed(values[i++]); y += signed(values[i++]);
                const px = x * scale, py = y * scale;
                if (feature.type === 1) {
                    shape.moveTo(px + paint.radius, py);
                    shape.arc(px, py, paint.radius, 0, Math.PI * 2);
                } else if (cmd === 1) shape.moveTo(px, py);
                else shape.lineTo(px, py);
            }
        }
        ctx.save();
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
        return shape;
    }

    async function drawTile(buffer, style, denominator) {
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
                        (r.key == null || (Object.hasOwn(properties,r.key) && String(properties[r.key]) === r.value)))
                    .flatMap(r => r.paints.filter(p => p.type === feature.type))
                    : [{stroke:style.stroke, fill:style.fill, width:1.5, radius:3, fillAlpha:1, strokeAlpha:1, dash:[]}];
                for (const paint of paints) {
                    const shape = drawFeature(ctx,feature,256/layer.extent,paint);
                    if (shape) objects.push({shape, paint, type:feature.type, properties, layer:layer.name});
                }
            }
        }
        return {canvas, objects, ctx};
    }

    function createProvider(C, url, maximumLevel, style) {
        if (!window.protobuf) throw new Error('벡터 타일 해석 모듈을 불러오지 못했습니다.');
        const tilingScheme = new C.WebMercatorTilingScheme();
        const blank = document.createElement('canvas');
        blank.width = blank.height = 256;
        const cache = new Map();
        return {
            tilingScheme, rectangle: tilingScheme.rectangle,
            tileWidth: 256, tileHeight: 256, minimumLevel: 0, maximumLevel,
            hasAlphaChannel: true, errorEvent: new C.Event(),
            requestImage(x, y, level, request) {
                const address = url.replaceAll('{z}', level).replaceAll('{x}', x)
                    .replaceAll('{y}', y).replaceAll('{reverseY}', tilingScheme.getNumberOfYTilesAtLevel(level) - y - 1);
                const result = new C.Resource({ url: address, request }).fetchArrayBuffer();
                return result?.then(async buffer => {
                    const denominator = (2 * Math.PI * tilingScheme.ellipsoid.maximumRadius) / (256 * 2 ** level * 0.00028);
                    const tile = await drawTile(buffer, style, denominator);
                    const key = `${level}/${x}/${y}`;
                    cache.delete(key);
                    cache.set(key,tile);
                    if (cache.size > 64) cache.delete(cache.keys().next().value);
                    return tile.canvas;
                }, error => {
                    if (error.statusCode === 404) return blank;
                    throw error;
                });
            },
            pickFeatures(x,y,level,longitude,latitude) {
                const tile = cache.get(`${level}/${x}/${y}`);
                if (!tile) return Promise.resolve([]);
                const point = tilingScheme.projection.project(new C.Cartographic(longitude, latitude));
                const rect = tilingScheme.tileXYToNativeRectangle(x,y,level);
                const px = 256 * (point.x - rect.west) / (rect.east - rect.west);
                const py = 256 * (rect.north - point.y) / (rect.north - rect.south);
                const results = [];
                const seen = new Set();
                for (const item of tile.objects.slice().reverse()) {
                    if (seen.has(item.properties)) continue;
                    tile.ctx.lineWidth = Math.max(item.paint.width,8);
                    const area = item.type !== 2 && item.paint.fill && item.paint.fillAlpha > 0;
                    const stroke = item.paint.stroke && item.paint.width > 0 && item.paint.strokeAlpha > 0;
                    if (!(area && tile.ctx.isPointInPath(item.shape,px,py,'evenodd')) &&
                        !(stroke && tile.ctx.isPointInStroke(item.shape,px,py))) continue;
                    const info = new C.ImageryLayerFeatureInfo();
                    info.name = item.layer;
                    info.position = new C.Cartographic(longitude,latitude);
                    info.attributeText = JSON.stringify(item.properties,null,2);
                    results.push(info);
                    seen.add(item.properties);
                    if (results.length >= 10) break;
                }
                return Promise.resolve(results);
            }
        };
    }

    window.LocalVectorTiles = { createProvider, parseSld };
})();
