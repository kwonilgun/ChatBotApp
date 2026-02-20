/**
 * 음성 대화 화면: STT → 로컬 LLM → TTS
 * 마이크로 말하기 → 텍스트 → LM Studio API → 답변 텍스트 → TTS 재생
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  PermissionsAndroid,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import Voice from '@react-native-voice/voice';
import Tts from 'react-native-tts';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { launchCamera, type ImagePickerResponse } from 'react-native-image-picker';
import {
  sendChat,
  sendChatWithImage,
  DEFAULT_BASE_URL,
  DEFAULT_VISION_MODEL,
  MAX_HISTORY_MESSAGES,
  type ChatMessage,
} from '../services/llmService';

const STORAGE_KEY_BASE_URL = 'lm_studio_base_url';
const STORAGE_KEY_MODEL = 'lm_studio_model';

/** LLM 응답의 마크다운(*, ** 등)을 제거해 TTS가 자연스럽게 읽도록 변환 */
function textForTts(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, '$1') // **굵게** → 굵게
    .replace(/\*([^*]+)\*/g, '$1')     // *기울임* → 기울임
    .replace(/\*\*/g, '')              // 남은 **
    .replace(/\*/g, '')                // 남은 *
    .replace(/__([^_]+)__/g, '$1')     // __굵게__
    .replace(/_([^_]+)_/g, '$1')       // _기울임_
    .replace(/`+([^`]+)`+/g, '$1')     // `코드`
    .replace(/#+\s*/g, '')             // # 제목
    .replace(/\s+/g, ' ')              // 연속 공백
    .trim();
}

export function VoiceChatScreen({ onEnterLiveCamera }: { onEnterLiveCamera?: () => void } = {}) {
  const { height } = useWindowDimensions();
  const verticalMargin = height * 0.05;

  const [baseUrl, setBaseUrl] = useState(DEFAULT_BASE_URL);
  const [model, setModel] = useState(DEFAULT_VISION_MODEL); // 카메라용 비전 모델 기본값
  const [transcript, setTranscript] = useState('');
  const [reply, setReply] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [permissionGranted, setPermissionGranted] = useState(false);
  const [cameraPermissionGranted, setCameraPermissionGranted] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const conversationHistory = useRef<ChatMessage[]>([]);
  const latestTranscriptRef = useRef('');

  const loadSavedSettings = useCallback(async () => {
    try {
      const [savedUrl, savedModel] = await Promise.all([
        AsyncStorage.getItem(STORAGE_KEY_BASE_URL),
        AsyncStorage.getItem(STORAGE_KEY_MODEL),
      ]);
      if (savedUrl) setBaseUrl(savedUrl);
      if (savedModel) setModel(savedModel);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadSavedSettings();
  }, [loadSavedSettings]);

  useEffect(() => {
    return () => {
      Voice.destroy().then(Voice.removeAllListeners);
    };
  }, []);

  const requestCameraPermission = useCallback(async (): Promise<boolean> => {
    if (Platform.OS !== 'android') {
      setCameraPermissionGranted(true);
      return true;
    }
    try {
      const granted = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.CAMERA,
        {
          title: '카메라 권한',
          message: '물체를 촬영해 분석하려면 카메라 접근이 필요합니다.',
          buttonNeutral: '나중에',
          buttonNegative: '취소',
          buttonPositive: '허용',
        }
      );
      const ok = granted === PermissionsAndroid.RESULTS.GRANTED;
      setCameraPermissionGranted(ok);
      if (!ok) {
        Alert.alert(
          '권한 필요',
          '카메라 권한을 허용해야 물체 분석 기능을 사용할 수 있습니다.'
        );
      }
      return ok;
    } catch {
      setCameraPermissionGranted(false);
      Alert.alert('오류', '카메라 권한 요청 실패');
      return false;
    }
  }, []);

  const requestPermission = useCallback(async () => {
    if (Platform.OS !== 'android') {
      setPermissionGranted(true);
      return;
    }
    try {
      const granted = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        {
          title: '마이크 권한',
          message: '음성 인식을 위해 마이크 접근이 필요합니다.',
          buttonNeutral: '나중에',
          buttonNegative: '취소',
          buttonPositive: '허용',
        }
      );
      setPermissionGranted(granted === PermissionsAndroid.RESULTS.GRANTED);
      if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
        Alert.alert('권한 필요', '마이크 권한을 허용해야 음성 인식을 사용할 수 있습니다.');
      }
    } catch {
      setPermissionGranted(false);
      Alert.alert('오류', '권한 요청 실패');
    }
  }, []);

  const initTts = useCallback(async () => {
    try {
      await Tts.getInitStatus();
      await Tts.setDefaultLanguage('ko-KR');
    } catch {
      try {
        await Tts.setDefaultLanguage('en-US');
      } catch {
        // ignore
      }
    }
  }, []);

  const startListening = useCallback(async () => {
    if (!permissionGranted) {
      await requestPermission();
      if (!permissionGranted) return;
    }
    setReply('');
    setTranscript('');
    try {
      await Voice.start('ko-KR');
    } catch (e) {
      Alert.alert('음성 인식 오류', (e as Error).message);
    }
  }, [permissionGranted, requestPermission]);

  const sendToLlm = useCallback(
    async (textToSend: string) => {
      const text = textToSend.trim();
      if (!text || text === '(인식 실패)') {
        setReply('말씀을 인식하지 못했습니다. 다시 말해 주세요.');
        await initTts();
        Tts.speak('말씀을 인식하지 못했습니다. 다시 말해 주세요.');
        return;
      }
      setIsLoading(true);
      setReply('');
      try {
        const response = await sendChat(text, { baseUrl, model }, conversationHistory.current);
        setReply(response);
        conversationHistory.current = [
          ...conversationHistory.current,
          { role: 'user' as const, content: text },
          { role: 'assistant' as const, content: response },
        ].slice(-MAX_HISTORY_MESSAGES);
        await initTts();
        Tts.speak(textForTts(response));
      } catch (e) {
        const msg = (e as Error).message;
        setReply(`오류: ${msg}`);
        Alert.alert('LLM 오류', 'LM Studio 서버 주소와 실행 여부를 확인하세요.\n\n' + msg);
      } finally {
        setIsLoading(false);
      }
    },
    [baseUrl, model, initTts]
  );

  const stopListeningAndSend = useCallback(async () => {
    try {
      await Voice.stop();
    } catch {
      // ignore
    }
    setIsListening(false);
    const text = (latestTranscriptRef.current || transcript).trim();
    await sendToLlm(text);
  }, [transcript, sendToLlm]);

  const captureAndSendImage = useCallback(async () => {
    if (!cameraPermissionGranted) {
      const ok = await requestCameraPermission();
      if (!ok) return;
    }
    setIsLoading(true);
    setReply('');
    setTranscript('');
    launchCamera(
      {
        mediaType: 'photo',
        includeBase64: true,
        quality: 0.5,
        maxWidth: 512,
        maxHeight: 512,
      },
      async (response: ImagePickerResponse) => {
        if (response.didCancel) {
          setIsLoading(false);
          return;
        }
        if (response.errorCode) {
          setIsLoading(false);
          Alert.alert(
            '카메라 오류',
            response.errorMessage || '사진을 촬영하지 못했습니다.'
          );
          return;
        }
        const base64 = response.assets?.[0]?.base64;
        const mimeType = response.assets?.[0]?.type;
        if (!base64) {
          setIsLoading(false);
          Alert.alert('오류', '이미지를 읽지 못했습니다.');
          return;
        }
        const prompt =
          '지금 카메라에 보이는 것을 설명해줘. 물레(pottery wheel)가 있으면 그 상태나 주변 상황도 알려줘.';
        const mime =
          mimeType === 'image/png'
            ? 'image/png'
            : mimeType === 'image/webp'
              ? 'image/webp'
              : 'image/jpeg';
        try {
          const resp = await sendChatWithImage(
            prompt,
            base64,
            mime,
            { baseUrl, model },
            conversationHistory.current
          );
          setReply(resp);
          setTranscript('[카메라로 촬영한 이미지]');
          conversationHistory.current = [
            ...conversationHistory.current,
            { role: 'user' as const, content: `[이미지 첨부] ${prompt}` },
            { role: 'assistant' as const, content: resp },
          ].slice(-MAX_HISTORY_MESSAGES);
          await initTts();
          Tts.speak(textForTts(resp));
        } catch (e) {
          const msg = (e as Error).message;
          setReply(`오류: ${msg}`);
          Alert.alert(
            'LLM 오류',
            'LM Studio에서 비전 모델(qwen3-vl-4b 등)을 로드하고, 설정에서 모델명을 확인하세요.\n\n' +
              msg
          );
        } finally {
          setIsLoading(false);
        }
      }
    );
  }, [
    cameraPermissionGranted,
    requestCameraPermission,
    baseUrl,
    model,
    initTts,
  ]);

  const sendToLlmRef = useRef(sendToLlm);
  sendToLlmRef.current = sendToLlm;

  useEffect(() => {
    Voice.onSpeechStart = () => {
      setIsListening(true);
      setTranscript('');
      setReply('');
      latestTranscriptRef.current = '';
    };
    Voice.onSpeechEnd = () => {
      setIsListening(false);
    };
    Voice.onSpeechResults = (e) => {
      const value = e.value?.[0] ?? '';
      const next =
        latestTranscriptRef.current ? `${latestTranscriptRef.current} ${value}` : value;
      latestTranscriptRef.current = next;
      setTranscript(next);
      if (value?.trim()) {
        Voice.stop().catch(() => {});
        setIsListening(false);
        sendToLlmRef.current(next);
      }
    };
    Voice.onSpeechError = (e) => {
      setIsListening(false);
      if (e.error?.code !== 'no-speech' && e.error?.message) {
        setTranscript((prev) => prev || '(인식 실패)');
      }
    };

    return () => {
      Voice.onSpeechStart = () => {};
      Voice.onSpeechEnd = () => {};
      Voice.onSpeechResults = () => {};
      Voice.onSpeechError = () => {};
    };
  }, []);

  const saveSettings = useCallback(async () => {
    try {
      await Promise.all([
        AsyncStorage.setItem(STORAGE_KEY_BASE_URL, baseUrl),
        AsyncStorage.setItem(STORAGE_KEY_MODEL, model),
      ]);
      setShowSettings(false);
    } catch {
      Alert.alert('저장 실패', '설정을 저장하지 못했습니다.');
    }
  }, [baseUrl, model]);

  return (
    <View style={styles.container}>
      <View style={[styles.screenWrapper, { marginTop: verticalMargin, marginBottom: verticalMargin }]}>
      <View style={styles.header}>
        <Text style={styles.title}>음성 대화 (로컬 LLM)</Text>
        <TouchableOpacity
          style={styles.settingsBtn}
          onPress={() => setShowSettings(!showSettings)}
        >
          <Text style={styles.settingsBtnText}>설정</Text>
        </TouchableOpacity>
      </View>

      {showSettings && (
        <View style={styles.settingsBox}>
          <Text style={styles.label}>LM Studio 서버 주소 (PC IP:포트)</Text>
          <TextInput
            style={styles.input}
            value={baseUrl}
            onChangeText={setBaseUrl}
            placeholder="http://192.168.0.10:1234"
            placeholderTextColor="#888"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Text style={[styles.label, styles.labelModel]}>
            모델 ID (카메라는 비전 모델 필요)
          </Text>
          <TextInput
            style={styles.input}
            value={model}
            onChangeText={setModel}
            placeholder="qwen3-vl-4b"
            placeholderTextColor="#888"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <TouchableOpacity style={styles.saveBtn} onPress={saveSettings}>
            <Text style={styles.saveBtnText}>저장</Text>
          </TouchableOpacity>
        </View>
      )}

      <ScrollView
        style={styles.content}
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={true}
      >
        <Text style={styles.sectionLabel}>내가 한 말</Text>
        <View style={styles.bubble}>
          <Text style={styles.transcript}>
            {isListening ? (transcript || '듣고 있어요...') : transcript || '—'}
          </Text>
        </View>

        {isLoading && (
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color="#1a73e8" />
            <Text style={styles.loadingText}>답변 생성 중...</Text>
          </View>
        )}

        {reply ? (
          <>
            <Text style={styles.sectionLabel}>답변</Text>
            <View style={[styles.bubble, styles.replyBubble]}>
              <Text style={styles.replyText}>{reply}</Text>
            </View>
          </>
        ) : null}
      </ScrollView>

      <View style={styles.footer}>
        {!isListening ? (
          <>
            <TouchableOpacity
              style={[styles.micBtn, !permissionGranted && styles.micBtnDisabled]}
              onPress={startListening}
              disabled={!permissionGranted && Platform.OS === 'android'}
            >
              <Text style={styles.micBtnText}>🎤 말하기</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.cameraBtn}
              onPress={captureAndSendImage}
              disabled={isLoading}
            >
              <Text style={styles.cameraBtnText}>📷 카메라로 물체 보기</Text>
            </TouchableOpacity>
            {onEnterLiveCamera && (
              <TouchableOpacity
                style={styles.liveCameraBtn}
                onPress={onEnterLiveCamera}
                disabled={isLoading}
              >
                <Text style={styles.cameraBtnText}>📹 실시간 카메라 대화</Text>
              </TouchableOpacity>
            )}
          </>
        ) : (
          <TouchableOpacity style={styles.stopBtn} onPress={stopListeningAndSend}>
            <Text style={styles.stopBtnText}>전송 후 답변 받기</Text>
          </TouchableOpacity>
        )}
        {!permissionGranted && Platform.OS === 'android' && (
          <TouchableOpacity style={styles.permBtn} onPress={requestPermission}>
            <Text style={styles.permBtnText}>마이크 권한 허용</Text>
          </TouchableOpacity>
        )}
        {!cameraPermissionGranted && Platform.OS === 'android' && (
          <TouchableOpacity style={styles.permBtn} onPress={requestCameraPermission}>
            <Text style={styles.permBtnText}>카메라 권한 허용</Text>
          </TouchableOpacity>
        )}
      </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5f5f5',
  },
  screenWrapper: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
  },
  title: {
    fontSize: 18,
    fontWeight: '600',
    color: '#1a1a1a',
  },
  settingsBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  settingsBtnText: {
    fontSize: 14,
    color: '#1a73e8',
  },
  settingsBox: {
    padding: 16,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
  },
  label: {
    fontSize: 12,
    color: '#666',
    marginBottom: 4,
  },
  labelModel: {
    marginTop: 12,
  },
  input: {
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    backgroundColor: '#fff',
    color: '#1a1a1a',
  },
  saveBtn: {
    marginTop: 10,
    alignSelf: 'flex-start',
    paddingVertical: 8,
    paddingHorizontal: 16,
    backgroundColor: '#1a73e8',
    borderRadius: 8,
  },
  saveBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  content: {
    flex: 1,
  },
  contentContainer: {
    padding: 16,
    paddingBottom: 24,
    flexGrow: 1,
  },
  sectionLabel: {
    fontSize: 12,
    color: '#666',
    marginBottom: 4,
    marginTop: 8,
  },
  bubble: {
    backgroundColor: '#e8f0fe',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#d2e3fc',
  },
  replyBubble: {
    backgroundColor: '#fff',
    borderColor: '#e0e0e0',
  },
  transcript: {
    fontSize: 15,
    color: '#1a1a1a',
  },
  replyText: {
    fontSize: 15,
    color: '#1a1a1a',
    lineHeight: 22,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
    gap: 8,
  },
  loadingText: {
    fontSize: 14,
    color: '#666',
  },
  footer: {
    padding: 16,
    paddingBottom: 24,
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#e0e0e0',
  },
  micBtn: {
    backgroundColor: '#1a73e8',
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  micBtnDisabled: {
    backgroundColor: '#ccc',
  },
  micBtnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  cameraBtn: {
    backgroundColor: '#2e7d32',
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 10,
  },
  liveCameraBtn: {
    backgroundColor: '#7b1fa2',
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 10,
  },
  cameraBtnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  stopBtn: {
    backgroundColor: '#d32f2f',
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  stopBtnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  permBtn: {
    marginTop: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  permBtnText: {
    color: '#1a73e8',
    fontSize: 14,
  },
});
