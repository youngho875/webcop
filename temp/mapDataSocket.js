(function (root) {

    "use strict";

    // =====================================================
    // 전역 변수
    // =====================================================

    const receivedData = new Map();
     const markers = new Map();
    let socket = null;
    let ui = null;

    let reconnectTimer = null;
    let reconnectEnabled = false;
    let lastAddress = "";

    const RECONNECT_INTERVAL = 3000;

    const MAX_MESSAGE_SIZE = 10 * 1024 * 1024;


    // =====================================================
    // 숫자 변환
    // =====================================================

    function number(value) {

        if (typeof value === "number") {
            return value;
        }

        if (typeof value === "string" && value.trim()) {
            return Number(value);
        }

        return NaN;
    }


    // =====================================================
    // 상태 메시지 표시
    // =====================================================

    function setStatus(text) {

        if (ui) {
            ui.status.textContent = text;
        }
    }


    // =====================================================
    // 개별 객체 데이터 파싱
    // =====================================================

    function parseMessage(message) {

        if (!message ||
            typeof message !== "object" ||
            Array.isArray(message)) {

            return null;
        }

        // ID
        const id =
            typeof message.id === "string" ||
            typeof message.id === "number"
                ? String(message.id).trim()
                : "";

        if (!id || id.length > 128) {
            return null;
        }

        // 시간
        const time = String(
            message.time ?? ""
        );

        // 명칭
        const name = String(
            message.name ?? id
        ).slice(0, 256);

        // 좌표
        const coordinates =
            message.coordinates ??
            message["좌표"] ??
            message;

        // 경도
        const lon = number(
            Array.isArray(coordinates)
                ? coordinates[0]
                : coordinates?.longitude ??
                  coordinates?.lon
        );

        // 위도
        const lat = number(
            Array.isArray(coordinates)
                ? coordinates[1]
                : coordinates?.latitude ??
                  coordinates?.lat
        );

        // 고도
        const height = number(
            Array.isArray(coordinates)
                ? coordinates[2]
                : coordinates?.height ??
                  coordinates?.altitude
        );

        // 좌표 유효성 검사
        if (!Number.isFinite(lon) ||
            Math.abs(lon) > 180 ||
            !Number.isFinite(lat) ||
            Math.abs(lat) > 90) {

            return null;
        }

        // SIDC 문자열
        const rawSidc =
            typeof message.sidc === "string"
                ? message.sidc.trim().toUpperCase()
                : "";

        const sidc =
            /^[A-Z0-9*-]{15}$|^\d{20}$/.test(rawSidc)
                ? rawSidc
                : "";

        // 전투력 속성
        const rawPower = number(
            message.combatPower
        );

        const combatPower =
            Number.isFinite(rawPower) &&
            rawPower >= 0 &&
            rawPower <= 100
                ? rawPower
                : null;

        // 기타정보
        const additionalInfo =
            message.additionalInfo ??
            message.info ??
            message["정보"] ??
            {};

        const info = (
            typeof additionalInfo === "string"
                ? additionalInfo
                : JSON.stringify(
                    additionalInfo,
                    null,
                    2
                ) ?? ""
        ).slice(0, 4096);

        return {
            id: id,
            time: time,
            name: name,
            sidc: sidc,
            lon: lon,
            lat: lat,
            height: Number.isFinite(height)
                ? height
                : null,
            combatPower: combatPower,
            additionalInfo: additionalInfo,
            info: info
        };
    }


    // =====================================================
    // 수신 데이터 저장
    // =====================================================
/*
    function display(data) {

        if (!data || !data.id) {
            return false;
        }

        // 동일 ID인 경우 기존 데이터 갱신
        receivedData.set(data.id, data);

        return true;
    }
*/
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
                    const symbol = new root.ms.Symbol(data.sidc, { size: 10 });
                    if (symbol.isValid()) image = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(symbol.asSVG());
                } catch {  }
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
/*
function display(data) {

    const viewer = root.CesiumViewer;
    const Cesium = root.Cesium;

    if (!viewer || !Cesium) {
        console.warn("Cesium Viewer 초기화 필요");
        return false;
    }

    if (!data || !data.id) {
        return false;
    }

    // 수신 데이터 저장
    receivedData.set(data.id, data);

    // 좌표 변환
    const position = Cesium.Cartesian3.fromDegrees(
        data.lon,
        data.lat,
        data.height ?? 0
    );

    // 고도가 없으면 지형에 밀착
    const heightReference =
        data.height == null
            ? Cesium.HeightReference.CLAMP_TO_GROUND
            : Cesium.HeightReference.NONE;

    // 기존 객체 검색
    let entry = markers.get(data.id);

    if (!entry ||
        entry.viewer !== viewer ||
        !viewer.entities.contains(entry.entity)) {

        // 신규 객체 생성
        const entity = viewer.entities.add({

            name: data.name || data.id,

            position: position,

            point: {
                pixelSize: 12,
                color: Cesium.Color.CYAN,
                outlineColor: Cesium.Color.BLACK,
                outlineWidth: 2,
                heightReference: heightReference
            },

            label: {
                text: data.name || data.id,
                font: "14px 맑은 고딕",
                fillColor: Cesium.Color.WHITE,
                outlineColor: Cesium.Color.BLACK,
                outlineWidth: 2,

                style: Cesium.LabelStyle.FILL_AND_OUTLINE,

                showBackground: true,

                backgroundColor:
                    Cesium.Color.BLACK.withAlpha(0.6),

                pixelOffset:
                    new Cesium.Cartesian2(0, -25),

                horizontalOrigin:
                    Cesium.HorizontalOrigin.CENTER,

                verticalOrigin:
                    Cesium.VerticalOrigin.BOTTOM,

                heightReference: heightReference
            }
        });

        entry = {
            viewer: viewer,
            entity: entity
        };

        markers.set(data.id, entry);

    } else {

        // 기존 객체 갱신
        const entity = entry.entity;

        entity.position = position;

        entity.name = data.name || data.id;

        entity.label.text = data.name || data.id;

        entity.point.heightReference = heightReference;

        entity.label.heightReference = heightReference;
    }

    viewer.scene.requestRender();

    return true;
}
*/    
    // =====================================================
    // 수신 데이터 테이블 표시
    // =====================================================

    function updateTable() {

        if (!ui || !ui.tableBody) {
            return;
        }

        const fragment =
            document.createDocumentFragment();

        for (const data of receivedData.values()) {

            const tr = document.createElement("tr");

            const values = [
                data.id,
                data.time,
                data.name,
                data.sidc,
                data.lon,
                data.lat,
                data.height ?? "-",
                data.combatPower !== null
                    ? data.combatPower + "%"
                    : "-",
                data.info
            ];

            for (const value of values) {

                const td = document.createElement("td");

                td.textContent = String(value);

                td.style.padding = "5px";
                td.style.border = "1px solid #666";
                td.style.whiteSpace = "nowrap";

                tr.appendChild(td);
            }

            fragment.appendChild(tr);
        }

        ui.tableBody.replaceChildren(fragment);
    }


    // =====================================================
    // 수신 데이터 처리
    // =====================================================

    function processPacket(packet) {

        if (!packet || typeof packet !== "object") {

            setStatus("잘못된 메시지 형식입니다.");
            return;
        }

        let items = [];

        // 배열만 전달된 경우
        if (Array.isArray(packet)) {

            items = packet;

        } else {

            switch (packet.type) {

                // 서버 접속 성공
                case "CONNECTED":

                    setStatus(
                        "서버 연결 성공 · 데이터 대기 중"
                    );

                    return;

                // 전체 객체 목록
                case "UNIT_LIST":

                    if (!Array.isArray(packet.data)) {

                        setStatus(
                            "UNIT_LIST 데이터 형식 오류"
                        );

                        return;
                    }

                    items = packet.data;

                    break;

                // 개별 객체
                case "UNIT_INFO":

                    items = [packet];

                    break;

                // Ping 응답
                case "PONG":

                    console.log(
                        "PONG 수신",
                        packet.time
                    );

                    return;

                // 접속자 수
                case "CLIENT_COUNT":

                    setStatus(
                        `접속자 수 ${packet.count}명`
                    );

                    return;

                // 서버 오류
                case "ERROR":

                    setStatus(
                        packet.message ??
                        "서버 오류 발생"
                    );

                    return;

                // 기존 단일 객체 형식 지원
                default:

                    if (packet.id !== undefined) {

                        items = [packet];

                    } else {

                        console.warn(
                            "지원하지 않는 메시지",
                            packet.type
                        );

                        return;
                    }

                    break;
            }
        }

        let successCount = 0;
        let errorCount = 0;

        // 배열 데이터 처리
        for (const item of items) {

            try {

                const data = parseMessage(item);

                if (!data) {

                    errorCount++;
                    continue;
                }

                if (display(data)) {
                    successCount++;
                }

            } catch (error) {

                errorCount++;

                console.error(
                    "객체 데이터 처리 오류",
                    error
                );
            }
        }

        // 모든 객체 처리 후 화면 갱신
        //updateTable();

        setStatus(
            `수신 ${items.length}개 / ` +
            `정상 ${successCount}개 / ` +
            `오류 ${errorCount}개 / ` +
            `저장 ${receivedData.size}개`
        );
    }


    // =====================================================
    // WebSocket 메시지 수신
    // =====================================================

    function receiveMessage(event) {

        if (typeof event.data !== "string") {

            setStatus("문자열 데이터만 지원합니다.");
            return;
        }

        // 메시지 크기 검사
        const byteSize = new TextEncoder()
            .encode(event.data).byteLength;

        if (byteSize > MAX_MESSAGE_SIZE) {

            setStatus("수신 데이터 크기 초과");
            return;
        }

        // 문자열 pong 처리
        if (event.data === "pong") {
            return;
        }

        try {

            const packet = JSON.parse(event.data);

            processPacket(packet);

        } catch (error) {

            console.error(
                "수신 메시지 처리 오류",
                error
            );

            setStatus("수신 메시지 처리 오류");
        }
    }


    // =====================================================
    // 자동 재접속 타이머 제거
    // =====================================================

    function clearReconnectTimer() {

        if (reconnectTimer !== null) {

            clearTimeout(reconnectTimer);

            reconnectTimer = null;
        }
    }


    // =====================================================
    // 자동 재접속
    // =====================================================

    function scheduleReconnect() {

        if (!reconnectEnabled || !lastAddress) {
            return;
        }

        clearReconnectTimer();

        setStatus("연결 종료 · 3초 후 재접속");

        reconnectTimer = setTimeout(function () {

            reconnectTimer = null;

            if (reconnectEnabled) {
                connect(lastAddress);
            }

        }, RECONNECT_INTERVAL);
    }


    // =====================================================
    // WebSocket 연결 종료
    // =====================================================

    function disconnect() {

        reconnectEnabled = false;

        clearReconnectTimer();

        const previous = socket;

        socket = null;

        if (previous &&
            previous.readyState < WebSocket.CLOSING) {

            previous.close();
        }

        setStatus("연결 종료");
    }


    // =====================================================
    // WebSocket 연결
    // =====================================================

    function connect(address) {

        let url;

        try {

            url = new URL(address);

            if (!["ws:", "wss:"].includes(url.protocol) ||
                url.username ||
                url.password ||
                url.hash) {

                throw new Error("잘못된 주소");
            }

        } catch (error) {

            setStatus(
                "ws:// 또는 wss:// 주소를 입력하세요."
            );

            return;
        }

        // 기존 연결 종료
        disconnect();

        lastAddress = url.href;
        reconnectEnabled = true;

        let connection;

        try {

            connection = new WebSocket(url.href);

        } catch (error) {

            reconnectEnabled = false;

            setStatus("웹소켓 연결 시작 실패");

            console.error(error);

            return;
        }

        socket = connection;

        setStatus("연결 중…");


        // -------------------------------------------------
        // 연결 성공
        // -------------------------------------------------

        connection.addEventListener("open", function () {

            if (socket !== connection) {
                return;
            }

            clearReconnectTimer();

            setStatus("연결됨 · 데이터 대기 중");

            console.log("WebSocket 연결 성공");
        });


        // -------------------------------------------------
        // 데이터 수신
        // -------------------------------------------------

        connection.addEventListener("message", function (event) {

            if (socket !== connection) {
                return;
            }

            receiveMessage(event);
        });


        // -------------------------------------------------
        // 연결 오류
        // -------------------------------------------------

        connection.addEventListener("error", function (event) {

            if (socket !== connection) {
                return;
            }

            console.error("WebSocket 오류", event);

            setStatus("연결 오류 · 서버 주소를 확인하세요.");
        });


        // -------------------------------------------------
        // 연결 종료
        // -------------------------------------------------

        connection.addEventListener("close", function (event) {

            if (socket !== connection) {
                return;
            }

            socket = null;

            console.log(
                "WebSocket 연결 종료",
                event.code
            );

            if (reconnectEnabled) {

                scheduleReconnect();

            } else {

                setStatus(
                    `연결 종료 (${event.code})`
                );
            }
        });
    }


    // =====================================================
    // 서버 메시지 전송
    // =====================================================

    function send(data) {

        if (!socket ||
            socket.readyState !== WebSocket.OPEN) {

            setStatus("서버가 연결되지 않았습니다.");

            return false;
        }

        try {

            socket.send(JSON.stringify(data));

            return true;

        } catch (error) {

            console.error("데이터 전송 실패", error);

            return false;
        }
    }


    // =====================================================
    // 전체 데이터 요청
    // =====================================================

    function requestData() {

        return send({
            type: "GET_UNIT_LIST"
        });
    }


    // =====================================================
    // Ping 전송
    // =====================================================

    function ping() {

        return send({
            type: "PING"
        });
    }


    // =====================================================
    // 수신 데이터 제거
    // =====================================================

    function clearDisplay() {

        receivedData.clear();

        //updateTable();

        setStatus("수신 데이터를 지웠습니다.");
    }


    // =====================================================
    // 전체 데이터 반환
    // =====================================================

    function getAllData() {

        return Array.from(receivedData.values());
    }


    // =====================================================
    // ID별 데이터 반환
    // =====================================================

    function getData(id) {

        return receivedData.get(String(id)) ?? null;
    }


    // =====================================================
    // 테이블 생성
    // =====================================================

    function createTable() {

        const container = document.createElement("div");

        container.style.overflow = "auto";
        container.style.maxHeight = "250px";
        container.style.maxWidth = "100%";
        container.style.marginTop = "10px";

        const table = document.createElement("table");

        table.style.borderCollapse = "collapse";
        table.style.fontSize = "12px";
        table.style.width = "100%";

        const thead = document.createElement("thead");

        const tr = document.createElement("tr");

        const headers = [
            "ID",
            "시간",
            "명칭",
            "SIDC",
            "경도",
            "위도",
            "고도",
            "전투력",
            "기타정보"
        ];

        for (const header of headers) {

            const th = document.createElement("th");

            th.textContent = header;

            th.style.padding = "6px";
            th.style.border = "1px solid #666";
            th.style.whiteSpace = "nowrap";
            th.style.background = "#334155";
            th.style.color = "#ffffff";

            tr.appendChild(th);
        }

        thead.appendChild(tr);

        const tbody = document.createElement("tbody");

        table.append(thead, tbody);

        container.appendChild(table);

        ui.tableBody = tbody;

        return container;
    }


    // =====================================================
    // WebSocket 설정 다이얼로그
    // =====================================================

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


    // =====================================================
    // 외부 공개 함수
    // =====================================================

    root.MapDataSocketDialog = Object.freeze({

        show,
        connect,
        disconnect,
        send,
        ping,
        requestData,
        clearDisplay,
        getData,
        getAllData

    });

})(window);