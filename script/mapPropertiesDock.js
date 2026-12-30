(() => {
    function show(features) {
        const contents = window.LayerManager?.getPropertiesPanel?.(features.length > 0);
        if (!contents) return;
        if (!features.length) {
            contents.textContent = '선택한 위치에서 조회된 지도 객체가 없습니다.';
            return;
        }
        contents.style.overflowWrap = 'anywhere';
        contents.setAttribute('aria-live','polite');
        contents.replaceChildren();
        for (const feature of features) {
            const heading = document.createElement('h4');
            heading.textContent = [feature.displayName,feature.name].filter(Boolean).join(' · ') || '지도 레이어';
            contents.append(heading);
            let attributes;
            try { attributes = JSON.parse(feature.attributeText); } catch { attributes = null; }
            const grid = document.createElement('dl');
            grid.style.cssText = 'display:grid;grid-template-columns:minmax(65px,1fr) 2fr;gap:5px 10px;margin:0 0 12px';
            for (const [key,value] of Object.entries(attributes || {})) {
                const field = document.createElement('dt'), description = document.createElement('dd');
                field.textContent = key;
                description.textContent = value == null ? '—' : String(value);
                description.style.margin = '0';
                grid.append(field,description);
            }
            if (grid.children.length) contents.append(grid);
            else if (!attributes && feature.attributeText) {
                const pre = document.createElement('pre');
                pre.style.whiteSpace = 'pre-wrap';
                pre.textContent = feature.attributeText;
                contents.append(pre);
            } else contents.append(document.createTextNode('저장된 속성이 없습니다.'));
        }
    }
    window.MapPropertiesDock = {show};
})();
