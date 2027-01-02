(() => {
    const scaleProperties = new WeakMap();
    function factor(viewer) {
        const frustum = viewer.camera.frustum;
        const canvas = viewer.scene.canvas;
        const height = Math.max(0,viewer.camera.positionCartographic?.height || 0);
        const mpp = Number.isFinite(frustum.fovy) ?
            2 * height * Math.tan(frustum.fovy / 2) / canvas.clientHeight :
            (frustum.width ?? (frustum.right - frustum.left)) / canvas.clientWidth;
        return Number.isFinite(mpp) && mpp > 0 ? Math.max(.55,Math.min(2.2,Math.sqrt(600/mpp))) : 1;
    }
    function apply(entity) {
        const billboard = entity?.billboard, C = window.Cesium, viewer = window.CesiumViewer;
        if (!billboard || !viewer || entity.customData?.multipointTacticalGraphic) return;
        if (scaleProperties.has(billboard) && scaleProperties.get(billboard) === billboard.scale) return;
        const base = billboard.scale;
        billboard.scale = new C.CallbackProperty(time => (base?.getValue?.(time) ?? 1) * factor(viewer),false);
        scaleProperties.set(billboard,billboard.scale);
    }
    for (const name of ['military-symbol-added','military-symbol-updated'])
        document.addEventListener(name,event => apply(event.detail?.entity));
    window.WebCopSymbolScale = {apply};
})();
