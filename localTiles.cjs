const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = function installLocalTiles(app) {
    const root = process.env.WEBCOP_TILE_ROOT || (process.platform === 'win32' ? 'D:/map/tiledata' : '');
    app.get('/tiledata/*tile', async (req, res, next) => {
        if (!root || !path.isAbsolute(root)) return res.sendStatus(404);
        const pieces = req.params.tile;
        if (!Array.isArray(pieces) || !pieces.length ||
            pieces.some(p => !p || p === '.' || p === '..' || /[\\/:\0]/.test(p))) return res.sendStatus(400);
        const isSld = /\.sld$/i.test(pieces.at(-1));
        const [z, x, y] = pieces.slice(-3);
        if (!isSld && (!/^\d{1,2}$/.test(z) || Number(z) > 30 || !/^\d{1,10}$/.test(x) ||
            !/^\d{1,10}\.(png|jpe?g|webp|pbf|mvt)$/i.test(y))) return res.sendStatus(404);
        try {
            const base = await fs.realpath(root);
            const tile = await fs.realpath(path.join(base, ...pieces));
            const relative = path.relative(base, tile);
            if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
                return res.sendStatus(403);
            res.type(isSld ? 'application/xml' : /\.(?:pbf|mvt)$/i.test(y) ? 'application/vnd.mapbox-vector-tile' : path.extname(y));
            res.sendFile(tile, { maxAge: 3600000, dotfiles: 'deny' }, error => {
                if (error && !res.headersSent) next(error);
            });
        } catch (error) {
            if (['ENOENT','ENOTDIR'].includes(error.code)) return res.sendStatus(404);
            return next(error);
        }
    });
    app.get('/vendor/local-mvt-protobuf.js', (_req,res) =>
        res.sendFile(require.resolve('protobufjs/dist/protobuf.min.js')));
};
