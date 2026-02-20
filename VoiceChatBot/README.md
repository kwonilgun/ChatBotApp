# VoiceChatBot (음성 대화 + 카메라 앱)

STT(음성 인식) → 로컬 LLM(LM Studio) → TTS(음성 출력)와 **카메라로 물체 촬영 → 비전 LLM**, **실시간 카메라 대화** 기능을 구현한 React Native Android 앱입니다.

> ✅ **구현 완료**: 카메라 물체 분석, 실시간 카메라 대화(음성 질문 시 프레임 캡처 → LLM → TTS)가 동작합니다.

## 요구 사항

- Node.js (>= 22.11.0)
- Android Studio / Android SDK (Android 빌드용)
- **LM Studio**가 설치된 PC에서 **비전 지원 모델**(예: qwen3-vl-4b 등) 또는 qwen3-v1-8b 로드 후 **Local Server** 실행
- 스마트폰과 PC가 **같은 Wi‑Fi**에 연결

## LM Studio 설정

1. LM Studio에서 모델 로드
   - **음성만**: `qwen3-v1-8b` (텍스트 전용)
   - **카메라 물체 분석**: `qwen3-vl-4b` 등 **비전 모델** 필수 (qwen3-v1-8b는 이미지 미지원)
2. 좌측 메뉴에서 **Local Server** 실행 (기본 포트 `1234`)
3. PC의 **LAN IP** 확인 (예: `192.168.0.10`)
4. 앱 **설정**에서:
   - 서버 주소: `http://<PC_IP>:1234`
   - **모델 ID**: LM Studio에 로드한 모델명 (카메라용은 `qwen3-vl-4b` 등)

## 설치 및 실행

```bash
cd VoiceChatBot
npm install
npx react-native run-android
```

Metro 번들러는 별도 터미널에서 실행할 수 있습니다:

```bash
npm start
```

## 사용 방법

1. **말하기** 버튼을 누른 뒤 말합니다.
2. **전송 후 답변 받기** 버튼을 누르면 인식된 텍스트가 LM Studio로 전송되고, 답변이 오면 TTS로 재생됩니다.
3. **📷 카메라로 물체 보기** 버튼을 누르면 카메라가 열립니다. 사진을 촬영하면 이미지가 base64로 LM Studio에 전송되고, 물체 설명·물레 상태 분석 결과를 받아 TTS로 재생합니다.
4. **📹 실시간 카메라 대화**: 버튼을 누르면 카메라 프리뷰가 켜집니다.  
   - **질문하기** → 음성으로 질문 (예: "지금 화면에 뭐가 보여?", "물레 상태 어때?")  
   - 음성이 끝나면 **그 순간의 화면**이 자동 캡처되어 LLM에 전송  
   - 답변이 TTS로 재생되며, 대화 이력이 유지되어 후속 질문 가능  
   - **돌아가기**로 메인 화면 복귀
5. **설정**에서 LM Studio 서버 주소와 **모델 ID**를 변경할 수 있으며, 앱에 저장됩니다. 카메라 기능이 동작하지 않으면 모델을 비전 모델(`qwen3-vl-4b`)로 변경하세요.

## 프로젝트 구조

- `App.tsx` – 앱 진입점, 화면 전환 (VoiceChatScreen ↔ LiveCameraChatScreen)
- `src/screens/VoiceChatScreen.tsx` – 음성 대화 + 카메라 UI (STT, LLM 호출, TTS, 카메라 촬영)
- `src/screens/LiveCameraChatScreen.tsx` – 실시간 카메라 대화 (프리뷰 + 음성 질문 시 프레임 캡처 → LLM → TTS)
- `src/services/llmService.ts` – LM Studio OpenAI 호환 API 클라이언트 (`sendChat`, `sendChatWithImage`)

## 주요 기능

- **음성 대화**: 마이크 → STT → LM Studio → TTS
- **카메라 물체 분석**: 카메라 촬영 → base64 이미지 → 비전 LLM → 물체·물레 상태 설명 → TTS
- **실시간 카메라 대화**: 카메라 프리뷰 + 음성 질문 시 현재 프레임 캡처 → 비전 LLM → TTS (대화 이력 유지)
- **TTS 텍스트 변환**: LLM 응답의 마크다운(`*`, `**` 등)을 제거해 TTS가 자연스럽게 읽도록 변환

## 의존성

- `react-native-vision-camera` – 실시간 카메라 프리뷰 및 프레임 캡처
- `react-native-fs` – 캡처된 이미지 파일 → base64 변환
- `react-native-image-picker` – 사진 촬영(카메라로 물체 보기)
- `@react-native-voice/voice` – STT
- `react-native-tts` – TTS

## 참고

- Android **마이크 권한**과 **카메라 권한**이 필요합니다. 첫 실행 시 권한을 허용해 주세요.
- 카메라 기능(물체 보기, 실시간 대화)은 LM Studio의 **비전 지원 모델**이 필요합니다. qwen3-v1-8b가 텍스트 전용이면 qwen3-vl-4b 등 VLM으로 교체하세요.
- `@react-native-voice/voice`는 deprecated이며, 추후 `expo-speech-recognition` 등으로 교체를 고려할 수 있습니다.

## 응답 속도 개선 (앱 측)

- **이미지 압축**: 카메라 이미지 512×512·품질 50%, 실시간 대화는 640×480 포맷으로 축소해 전송량 감소
- **대화 이력 축소**: 최근 10개 메시지만 유지 (20 → 10)
- **max_tokens**: 기본 256으로 제한해 생성 시간 단축
