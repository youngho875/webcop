# webcop
cesium을 이용한 웹 상황도

2026.09.26
 - 필요없는 스크립트 모두 제거
 - 웹 소켓 / MQTT 코드 추가

지휘통제 및 일반작전->선->경계
지휘통제 및 일반작전->지역->경계

# 추가개발이 필요
1. 레이어 순위를 조절할 수 있도록 한다.
2. 벡터타일 속성 조회 시 문제
3. <LocalLayerName> 테그의 필요성 확인
4. sld 만들 시 타일별로 만들어야 하나?
   - 한개의 sld 파일로 통합이 가능한가?
5. websocket 추가
   -  npm install websockets
  
<Layer id="local-terrain" type="Terrain" name="로컬 터레인">
    <Path>D:/mapdata/terrain/layer.json</Path>
</Layer>

