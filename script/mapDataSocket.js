(function (root) {
    "use strict";

    const markers = new Map();
    const byEntity = new WeakMap();
    const MAX_BYTES = 10 * 1024 * 1024;
    const MAX_MARKERS = 5000;
    let socket = null;
    let ui = null;
    let propertyUI, selected, clickHandler, clickViewer;
    const number = value => (
        typeof value === "number" || (typeof value === "string" && value.trim())
    ) ? Number(value) : NaN;

    function parseMessage(message) {
        if (!message || typeof message !== "object" || Array.isArray(message)) return null;
        const id = ["string", "number"].includes(typeof message.id) ? String(message.id).trim() : "";
        const coordinates = message.coordinates ?? message["좌표"] ?? message;
        const lon = number(Array.isArray(coordinates) ? coordinates[0] : coordinates?.longitude ?? coordinates?.lon);
        const lat = number(Array.isArray(coordinates) ? coordinates[1] : coordinates?.latitude ?? coordinates?.lat);
        const height = number(Array.isArray(coordinates) ? coordinates[2] : coordinates?.height ?? coordinates?.altitude ?? coordinates?.alt);
        if (!id || id.length > 128 || !Number.isFinite(lon) || Math.abs(lon) > 180 ||
            !Number.isFinite(lat) || Math.abs(lat) > 90) return null;
        const rawSidc = typeof message.sidc === "string" ? message.sidc.trim().toUpperCase() : "";
        const sidc = /^[A-Z0-9*-]{15}$|^\d{20}$/.test(rawSidc) ? rawSidc : "";
        const name = typeof message.name === "string" && message.name.trim() ? message.name.trim().slice(0,256) : id;
        return { id, name, sidc, lon, lat, height: Number.isFinite(height) ? height : null, raw:message };
    }

    function showProperties(entry, reveal = true) {
        if (!entry?.data) return;
        const helper = root.CommunicationDialog;
        if (!propertyUI) {
            propertyUI = helper.create("webcop-map-data-properties", "지도 데이터 속성");
            propertyUI.dialog.style.width = "min(540px, calc(100vw - 16px))";
        }
        selected = entry;
        const {raw,name} = entry.data;
        const title = document.createElement("h3");
        title.textContent = name;
        const table = document.createElement("table");
        table.style.cssText = "border-collapse:collapse;width:100%;table-layout:fixed;font-size:13px;";
        const head = table.createTHead().insertRow();
        for (const label of ["항목","값"]) {
            const th = document.createElement("th");
            th.textContent = label;
            th.scope = "col";
            th.style.cssText = "text-align:left;background:#334155;padding:7px;border:1px solid #64748b;";
            head.appendChild(th);
        }
        head.cells[0].style.width = "32%";
        const body = table.createTBody();
        for (const [key,value] of Object.entries(raw)) {
            const row = body.insertRow();
            const valueText = value === null ? "null" : typeof value === "object" ? JSON.stringify(value,null,2) : String(value);
            for (const text of [key,valueText ?? ""]) {
                const cell = row.insertCell();
                cell.style.cssText = "padding:7px;border:1px solid #64748b;white-space:pre-wrap;overflow-wrap:anywhere;vertical-align:top;";
                cell.textContent = text.length > 16000 ? text.slice(0,16000)+"…" : text;
            }
        }
        propertyUI.body.replaceChildren(title,table);
        if (reveal) propertyUI.show();
    }

    function bindSymbolClicks(viewer,Cesium) {
        if (clickViewer === viewer) return;
        clickHandler?.destroy();
        clickViewer = viewer;
        clickHandler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
        clickHandler.setInputAction(({position}) => {
            if (!markers.size) return;
            const picked = viewer.scene.pick(position);
            const entry = byEntity.get(picked?.id);
            if (entry && markers.get(entry.data.id) === entry) showProperties(entry);
        },Cesium.ScreenSpaceEventType.LEFT_CLICK);
    }

    function display(data) {
        const viewer = root.CesiumViewer;
        const Cesium = root.Cesium;
        if (!viewer || !Cesium) return false;
        bindSymbolClicks(viewer,Cesium);
        let entry = markers.get(data.id);
        if (!entry && markers.size >= MAX_MARKERS) return false;
        if (!entry || entry.viewer !== viewer || !viewer.entities.contains(entry.entity)) {
            if (entry && entry.viewer !== viewer) entry.viewer.entities.remove(entry.entity);
            const entity = viewer.entities.add({
                point: { pixelSize: 10, color: Cesium.Color.CYAN, outlineColor: Cesium.Color.BLACK, outlineWidth: 1 },
                label: { font: "13px sans-serif", showBackground: true, pixelOffset: new Cesium.Cartesian2(0, -25) }
            });
            entry = { entity, viewer, sidc: null };
            markers.set(data.id, entry);
            byEntity.set(entity,entry);
        }
        const {entity} = entry;
        entity.name = data.name;
        entity.position = Cesium.Cartesian3.fromDegrees(data.lon, data.lat, data.height ?? 0);
        const heightReference = data.height === null ? Cesium.HeightReference.CLAMP_TO_GROUND : Cesium.HeightReference.NONE;
        if (data.sidc !== entry.sidc) {
            let image;
            if (data.sidc && root.ms?.Symbol) {
                try {
                    const symbol = new root.ms.Symbol(data.sidc, { size: 36 });
                    if (symbol.isValid()) image = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(symbol.asSVG());
                } catch { /* Unknown SIDC: keep the point marker. */ }
            }
            entity.billboard = image ? { image } : undefined;
            root.WebCopSymbolScale?.apply(entity);
            entity.point.show = !image;
            entry.sidc = data.sidc;
        }
        if (entity.billboard) entity.billboard.heightReference = heightReference;
        entity.point.heightReference = heightReference;
        entity.label.heightReference = heightReference;
        entity.label.text = data.name;
        entry.data = data;
        return true;
    }

    function processPacket(packet) {
        if (packet?.type === "CONNECTED") { setStatus("연결됨 · 데이터 대기 중"); return; }
        if (packet?.type === "PONG" || packet?.type === "CLIENT_COUNT") return;
        if (packet?.type === "ERROR") { setStatus(String(packet.message ?? "서버 오류")); return; }
        const items = Array.isArray(packet) ? packet : Array.isArray(packet?.data) ? packet.data :
            packet?.type === "UNIT_INFO" && packet.data && typeof packet.data === "object"
                ? [{...packet.data,time:packet.data.time ?? packet.time}] :
            packet && typeof packet === "object" && packet.id != null ? [packet] : [];
        if (!items.length) { setStatus("표시할 레코드가 없습니다. JSON 형식을 확인하세요."); return; }
        if (!root.CesiumViewer) { setStatus("지도가 아직 준비되지 않았습니다."); return; }
        let valid = 0;
        for (const item of items) {
            try {
                const data = parseMessage(item);
                if (data && display(data)) {
                    valid++;
                }
            } catch { /* A malformed record should not stop the rest of its packet. */ }
        }
        const viewer = root.CesiumViewer;
        viewer.scene.requestRender();
        if (selected && !propertyUI?.dialog.hidden) showProperties(selected,false);
        setStatus(`수신: ${valid}개 처리 · 제외 ${items.length-valid}개 · 표시 ${markers.size}개`);
    }

    function setStatus(text) { if (ui) ui.status.textContent = text; }
    function disconnect() {
        const previous = socket;
        socket = null;
        if (previous && previous.readyState < WebSocket.CLOSING) previous.close();
        setStatus("연결 종료");
    }

    function connect(address) {
        let url;
        try {
            url = new URL(address);
            if (!["ws:", "wss:"].includes(url.protocol) || url.username || url.password || url.hash) throw Error();
        } catch { setStatus("ws:// 또는 wss:// 웹소켓 주소를 입력하세요."); return; }
        disconnect();
        let connection;
        try { connection = new WebSocket(url.href); }
        catch { setStatus("웹소켓 연결을 시작하지 못했습니다."); return; }
        socket = connection;
        setStatus("연결 중…");
        connection.addEventListener("open", () => { if (socket === connection) setStatus("연결됨 · 데이터 대기 중"); });
        connection.addEventListener("error", () => { if (socket === connection) setStatus("연결 오류 · 서버 주소를 확인하세요."); });
        connection.addEventListener("close", event => {
            if (socket !== connection) return;
            socket = null;
            setStatus(`연결 종료 (${event.code})`);
        });
        connection.addEventListener("message", event => {
            if (socket !== connection || typeof event.data !== "string" || event.data === "pong") return;
            if (event.data.length > MAX_BYTES || new TextEncoder().encode(event.data).byteLength > MAX_BYTES) {
                setStatus("수신 메시지가 10 MB 제한을 초과했습니다.");
                return;
            }
            try { processPacket(JSON.parse(event.data)); }
            catch { setStatus("수신 JSON을 읽지 못했습니다."); }
        });
    }

    function show() {
        if (!ui) {
            const helper = root.CommunicationDialog;
            ui = helper.create("webcop-map-data-socket", "지도 데이터 웹소켓");
            const url = helper.createSettingInput("map-data-socket-url", "text", "");
            url.placeholder = "ws://서버주소:포트/경로";
            ui.body.appendChild(helper.makeWsRow("접속 주소", url));
            const actions = helper.createElement("div", "webcop-setting-actions webcop-setting-ws-actions");
            for (const [name, action] of [
                ["연결", () => connect(url.value.trim())],
                ["연결 종료", disconnect],
                ["표시 지우기", () => {
                    for (const {viewer,entity} of markers.values()) {
                        viewer.entities.remove(entity);
                        viewer.scene.requestRender();
                    }
                    markers.clear();
                    selected = null;
                    propertyUI?.hide();
                    setStatus("수신 데이터의 지도 표시를 지웠습니다.");
                }]
            ]) {
                const button = helper.createElement("button", "webcop-setting-button", name);
                button.type = "button";
                button.addEventListener("click", action);
                actions.appendChild(button);
            }
            ui.body.append(actions, ui.status);
            setStatus("연결되지 않음");
        }
        ui.show();
    }

    root.MapDataSocketDialog = Object.freeze({ show, ownsEntity: entity => byEntity.has(entity),
        hasMarkers: () => markers.size > 0 });
})(window);
