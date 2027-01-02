const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {findTagsByName,findTagByName,getAttribute,removeComments} = require('xml-utils');

async function terrainMetadata(file) {
    const data = JSON.parse(await fs.readFile(file,'utf8'));
    if (data.format !== 'quantized-mesh-1.0' || data.projection !== 'EPSG:4326') return data;
    const folder = path.dirname(file);
    const levels = (await fs.readdir(folder,{withFileTypes:true}))
        .filter(e => e.isDirectory() && /^(?:0|[1-9]\d?)$/.test(e.name))
        .map(e => Number(e.name));
    // The existing local export ends at z5. Leave large/custom exports
    // with their own manifests rather than crawling all their files.
    if (!levels.length || Math.max(...levels) > 8) return data;
    const available = Array.from({length:Math.max(...levels)+1},()=>[]);
    for (const z of levels) {
        const columns = await fs.readdir(path.join(folder,String(z)),{withFileTypes:true});
        const rows = new Map();
        for (const col of columns) {
            if (!col.isDirectory() || !/^\d+$/.test(col.name) || Number(col.name) >= 2 ** (z+1)) continue;
            const x = Number(col.name);
            for (const entry of await fs.readdir(path.join(folder,String(z),col.name),{withFileTypes:true})) {
                if (!entry.isFile() || !/^\d+\.terrain$/.test(entry.name)) continue;
                const y = Number(entry.name.split('.')[0]);
                if (y >= 2 ** z) continue;
                if (!rows.has(y)) rows.set(y,[]);
                rows.get(y).push(x);
            }
        }
        for (const [y,xs] of rows) {
            xs.sort((a,b)=>a-b);
            for (const x of xs) {
                const end = available[z].at(-1);
                if (end?.startY === y && end.endX + 1 === x) end.endX = x;
                else available[z].push({startX:x,endX:x,startY:y,endY:y});
            }
        }
    }
    const roots = [0,1].filter(x => !available[0].some(range => range.startX<=x && range.endX>=x));
    for (const x of roots) available[0].push({startX:x,endX:x,startY:0,endY:0});
    return {...data, scheme:data.scheme || data.schema || 'tms', available,maxzoom:available.length-1,
        webcopSyntheticRoots:roots};
}

module.exports = function installLocalTiles(app) {
    const root = process.env.WEBCOP_TILE_ROOT || (process.platform === 'win32' ? 'D:/map/tiledata' : '');
    const styleRoot = process.env.WEBCOP_STYLE_ROOT || (process.platform === 'win32' ? 'D:/map/styles' : '');
    const terrainRoot = process.env.WEBCOP_TERRAIN_ROOT || (root ? path.join(root, 'terrain') : '');
    const sourceFiles = process.env.WEBCOP_MAP_SOURCES ? [process.env.WEBCOP_MAP_SOURCES] :
        [path.join(__dirname,'map-sources.xml'), ...(process.platform === 'win32' ? ['D:/work/상황도/Release/Bin/map-sources.xml'] : [])];
    const tileSourceFiles = process.env.WEBCOP_TILE_SOURCES ? [process.env.WEBCOP_TILE_SOURCES] :
        [path.join(__dirname,'tile-source.xml'), path.join(__dirname,'tile-sources.xml'),
            ...(root ? ['tile-source.xml','tile-sources.xml'].map(name => path.join(root,name)) : []),
            ...(process.platform === 'win32' ? ['D:/work/상황도/Release/Bin/tile-source.xml','D:/work/상황도/Release/Bin/tile-sources.xml'] : [])];
    async function readFirst(files) {
        for (const file of files) {
            if (!path.isAbsolute(file)) continue;
            try {
                const xml = await fs.readFile(file,'utf8');
                if (xml.length > 2_000_000 || /<!DOCTYPE/i.test(xml)) {
                    const error = new Error('Invalid map XML');
                    error.status = 422;
                    throw error;
                }
                return xml;
            } catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
        return null;
    }
    const unescapeXml = text => text.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, entity => {
        const key = entity.slice(1,-1);
        if (key[0] !== '#') return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"})[key] || entity;
        const n = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2),16) : Number(key.slice(1));
        return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : entity;
    });
    let mountCache;
    async function getMounts() {
        if (mountCache?.expires > Date.now()) return mountCache.promise;
        const promise = (async () => {
            const xml = await readFirst(tileSourceFiles) ?? await readFirst(sourceFiles);
            const entries = Object.create(null), mounts = new Map();
            const add = (mode, source, directory, file = '') => {
                if (!path.isAbsolute(directory) || path.parse(directory).root === path.resolve(directory)) return;
                const id = crypto.createHash('sha256').update(mode+'\0'+source).digest('hex').slice(0,24);
                mounts.set(id,{directory,mode,file});
                (entries[source] ||= Object.create(null))[mode] = id;
            };
            for (const layer of findTagsByName(removeComments(xml || ''),'Layer')) {
                const value = name => unescapeXml((findTagByName(layer.inner,name)?.inner || '').trim());
                const type = (getAttribute(layer.outer,'type') || '').toUpperCase();
                const source = value('Path') || value('Endpoint');
                const normalized = source.replace(/\\/g,'/').replace(/\/+$/,'');
                if (['VECTORTILE','RASTER','CIB'].includes(type) && path.isAbsolute(normalized)) {
                    add('tile',source,normalized.replace(/\/\{z\}\/.*$/,''));
                }
                if (type === 'TERRAIN' && path.isAbsolute(normalized))
                    add('terrain',source,normalized.replace(/\/layer\.json$/i,''));
                const sld = value('StyleSLD'), style = sld.replace(/\\/g,'/');
                if (path.isAbsolute(style) && /\.sld$/i.test(style))
                    add('style',sld,path.dirname(style),path.basename(style));
            }
            return {entries,mounts};
        })();
        mountCache = {promise,expires:Date.now()+3000};
        return promise;
    }
    async function resolveMounted(defaultRoot, mode, pieces) {
        if (pieces[0] !== '__xml') return {root:defaultRoot,pieces};
        const mount = (await getMounts()).mounts.get(pieces[1]);
        if (!mount || mount.mode !== mode) return null;
        return {root:mount.directory,pieces:pieces.slice(2),file:mount.file};
    }
    app.get('/api/tile-mounts', async (_req,res,next) => {
        try { res.set('Cache-Control','no-store').json((await getMounts()).entries); }
        catch(error) { next(error); }
    });
    app.get('/api/tile-levels', async (req,res,next) => {
        const directory = req.query.directory;
        if (typeof directory !== 'string' || directory.length > 1024) return res.sendStatus(400);
        const parts = directory ? directory.split('/') : [];
        if (parts.some(part => !part || part === '.' || part === '..' || /[\\:\0]/.test(part)))
            return res.sendStatus(400);
        try {
            const target = await resolveMounted(root,'tile',parts);
            if (!target?.root || !path.isAbsolute(target.root)) return res.sendStatus(404);
            const base = await fs.realpath(target.root);
            const folder = await fs.realpath(path.join(base,...target.pieces));
            const relative = path.relative(base,folder);
            if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return res.sendStatus(403);
            const levels = (await fs.readdir(folder,{withFileTypes:true}))
                .filter(item => item.isDirectory() && /^\d{1,2}$/.test(item.name) && Number(item.name) <= 30)
                .map(item => Number(item.name));
            if (!levels.length) return res.sendStatus(404);
            const minZoom = Math.min(...levels), maxZoom = Math.max(...levels);
            let coverage;
            if (req.query.coverage === '1') {
                const ext = String(req.query.extension || '');
                if (!/^(png|jpe?g|webp)$/i.test(ext)) return res.sendStatus(400);
                const level = path.join(folder,String(minZoom));
                const columns = (await fs.readdir(level,{withFileTypes:true}))
                    .filter(item => item.isDirectory() && /^\d+$/.test(item.name));
                if (columns.length <= 512) {
                    let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1;
                    for (const column of columns) {
                        const x = Number(column.name);
                        const tiles = await fs.readdir(path.join(level,column.name),{withFileTypes:true});
                        for (const tile of tiles) {
                            if (!tile.isFile() || path.extname(tile.name).toLowerCase() !== '.' + ext.toLowerCase()) continue;
                            const row = path.basename(tile.name,path.extname(tile.name));
                            if (!/^\d+$/.test(row)) continue;
                            const y = Number(row);
                            if (x >= 2 ** minZoom || y >= 2 ** minZoom) continue;
                            minX = Math.min(minX,x); maxX = Math.max(maxX,x);
                            minY = Math.min(minY,y); maxY = Math.max(maxY,y);
                        }
                    }
                    if (maxY >= 0) coverage = {minX,maxX,minY,maxY};
                }
            }
            res.json({minZoom,maxZoom,coverage});
        } catch (error) {
            if (['ENOENT','ENOTDIR'].includes(error.code)) return res.sendStatus(404);
            next(error);
        }
    });
    const readCatalog = files => async (_req,res,next) => {
        try {
            const xml = await readFirst(files);
            if (xml === null) return res.sendStatus(404);
            return res.set('Cache-Control','no-store').type('application/xml').send(xml);
        } catch (error) { return next(error); }
    };
    app.get('/api/map-sources',readCatalog(sourceFiles));
    const gisFiles = process.env.WEBCOP_GIS_SOURCES ? [process.env.WEBCOP_GIS_SOURCES] :
        [path.join(__dirname,'ogc-source.xml'),path.join(__dirname,'ogc-sources.xml'),path.join(__dirname,'gis-sources.xml')];
    app.get('/api/gis-sources',readCatalog(gisFiles));
    for (const type of ['wms','wmts','wfs']) {
        const name = type+'-sources.xml';
        app.get('/api/'+type+'-sources',readCatalog([path.join(__dirname,name)]));
    }
    app.get('/api/tile-sources',readCatalog(tileSourceFiles));
    const serve = (root, mode) => async (req, res, next) => {
        let pieces = req.params.tile;
        if (!Array.isArray(pieces) || !pieces.length ||
            pieces.some(p => !p || p === '.' || p === '..' || /[\\/:\0]/.test(p))) return res.sendStatus(400);
        let target;
        try { target = await resolveMounted(root,mode,pieces); }
        catch(error) { return next(error); }
        if (!target?.root || !path.isAbsolute(target.root) || !target.pieces.length) return res.sendStatus(404);
        pieces = target.pieces;
        const isSld = /\.sld$/i.test(pieces.at(-1));
        if (target.file && isSld && (pieces.length !== 1 || pieces[0] !== target.file)) return res.sendStatus(404);
        // SLD PNG assets are served only from a symbols directory inside
        // the configured tile/style roots (realpath containment below).
        const isSymbol = mode !== 'terrain' && /\.png$/i.test(pieces.at(-1)) &&
            pieces.slice(0,-1).some(piece => piece.toLowerCase() === 'symbols');
        if (mode === 'style' && !isSld && !isSymbol) return res.sendStatus(404);
        const [z, x, y] = pieces.slice(-3);
        const terrain = mode === 'terrain';
        const metadata = terrain && pieces.at(-1) === 'layer.json';
        if (terrain && !metadata && (!/^\d{1,2}$/.test(z) || !/^\d{1,10}$/.test(x) || !/^\d{1,10}\.terrain$/.test(y))) return res.sendStatus(404);
        if (!terrain && !isSld && !isSymbol && (!/^\d{1,2}$/.test(z) || Number(z) > 30 || !/^\d{1,10}$/.test(x) ||
            !/^\d{1,10}\.(png|jpe?g|webp|pbf|mvt)$/i.test(y))) return res.sendStatus(404);
        try {
            const base = await fs.realpath(target.root);
            const tile = await fs.realpath(path.join(base, ...pieces));
            const relative = path.relative(base, tile);
            if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
                return res.sendStatus(403);
            if (metadata) return res.set('Cache-Control','no-cache').json(await terrainMetadata(tile));
            if (terrain && !metadata) {
                const handle = await fs.open(tile, 'r');
                try {
                    const header = Buffer.alloc(2);
                    await handle.read(header,0,2,0);
                    if (header[0] === 31 && header[1] === 139) res.set('Content-Encoding','gzip');
                } finally { await handle.close(); }
            }
            const ext = path.extname(pieces.at(-1));
            res.type(metadata ? 'application/json' : terrain ? 'application/vnd.quantized-mesh' :
                isSld ? 'application/xml' : /\.(?:pbf|mvt)$/i.test(y) ? 'application/vnd.mapbox-vector-tile' : ext);
            res.sendFile(tile, { maxAge: 3600000, dotfiles: 'deny' }, error => {
                if (error && !res.headersSent) next(error);
            });
        } catch (error) {
            if (['ENOENT','ENOTDIR'].includes(error.code)) return res.sendStatus(404);
            return next(error);
        }
    };
    app.get('/tiledata/*tile',serve(root,'tile'));
    app.get('/tile-styles/*tile',serve(styleRoot,'style'));
    app.get('/local-terrain/*tile',serve(terrainRoot,'terrain'));
    app.get('/vendor/local-mvt-protobuf.js', (_req,res) =>
        res.sendFile(require.resolve('protobufjs/dist/protobuf.min.js')));
};
