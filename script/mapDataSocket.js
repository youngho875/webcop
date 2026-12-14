(function (root) {
    "use strict";

    const markers = new Map();
    let socket = null;
    let ui = null;
    const escapeHtml = text => String(text).replace(/[&<>"']/g, c =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const number = value => (
        typeof value === "number" || (typeof value === "string" && value.trim())
    ) ? Number(value) : NaN;

    function parseMessage(message) {
        if (!message || typeof message !== "object") return null;
        const id = ["string", "number"].includes(typeof message.id) ? String(message.id).trim() : "";
        const coordinates = message.coordinates ?? message["좌표"] ?? message;
        const lon = number(Array.isArray(coordinates) ? coordinates[0] : coordinates?.longitude ?? coordinates?.lon);
        const lat = number(Array.isArray(coordinates) ? coordinates[1] : coordinates?.latitude ?? coordinates?.lat);
        const height = number(Array.isArray(coordinates) ? coordinates[2] : coordinates?.height ?? coordinates?.altitude);
        if (!id || id.length > 128 || !Number.isFinite(lon) || Math.abs(lon) > 180 ||
            !Number.isFinite(lat) || Math.abs(lat) > 90) return null;
        const rawSidc = typeof message.sidc === "string" ? message.sidc.trim().toUpperCase() : "";
        const sidc = /^[A-Z0-9*-]{15}$|^\d{20}$/.test(rawSidc) ? rawSidc : "";
        const rawInfo = message.info ?? message["정보"] ?? "";
        const info = (typeof rawInfo === "string" ? rawInfo : JSON.stringify(rawInfo) ?? "").slice(0, 4096);
        return { id, sidc, lon, lat, height: Number.isFinite(height) ? height : null, info };
    }

    function display(data) {
        const viewer = root.CesiumViewer;
        const Cesium = root.Cesium;
        if (!viewer || !Cesium) return false;
        let entry = markers.get(data.id);
        if (!entry || entry.viewer !== viewer || !viewer.entities.contains(entry.entity)) {
            if (entry && entry.viewer !== viewer) entry.viewer.entities.remove(entry.entity);
            const entity = viewer.entities.add({
                point: { pixelSize: 10, color: Cesium.Color.CYAN, outlineColor: Cesium.Color.BLACK, outlineWidth: 1 },
                label: { font: "13px sans-serif", showBackground: true, pixelOffset: new Cesium.Cartesian2(0, -25) }
            });
            entry = { entity, viewer, sidc: null };
            markers.set(data.id, entry);
        }
        const {entity} = entry;
        entity.name = data.id;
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
            entity.point.show = !image;
            entry.sidc = data.sidc;
        }
        if (entity.billboard) entity.billboard.heightReference = heightReference;
        entity.point.heightReference = heightReference;
        entity.label.heightReference = heightReference;
        entity.label.text = data.info ? `${data.id}\n${data.info.replace(/\s+/g, " ").slice(0, 90)}` : data.id;
        entity.description = `<b>ID:</b> ${escapeHtml(data.id)}<br><b>SIDC:</b> ${escapeHtml(data.sidc || "-")}<br>` +
            `<b>경도 / 위도:</b> ${data.lon} / ${data.lat}<br><b>정보:</b><pre>${escapeHtml(data.info)}</pre>`;
        viewer.scene.requestRender();
        return true;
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
            if (socket !== connection || typeof event.data !== "string" || event.data.length > 65536) return;
            let data;
            try { data = parseMessage(JSON.parse(event.data)); } catch { /* Ignore malformed JSON. */ }
            if (!data) { setStatus("표시할 수 없는 메시지 · ID와 좌표를 확인하세요."); return; }
            setStatus(display(data) ? `수신: ${data.id} · 표시 객체 ${markers.size}개` : "지도가 준비되지 않았습니다.");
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

    root.MapDataSocketDialog = Object.freeze({ show });
})(window);
