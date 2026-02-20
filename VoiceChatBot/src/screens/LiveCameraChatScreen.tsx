/**
 * 실시간 카메라 대화 화면
 * 카메라 프리뷰 + 음성 질문 시 현재 프레임 캡처 → LLM 전송 → TTS 재생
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
  TouchableOpacity,
  View,
} from 'react-native';
import {
  Camera,
  useCameraDevice,
  useCameraFormat,
  useCameraPermission,
} from 'react-native-vision-camera';
import Voice from '@react-native-voice/voice';
import Tts from 'react-native-tts';
import RNFS from 'react-native-fs';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  sendChatWithImage,
  DEFAULT_BASE_URL,
  DEFAULT_VISION_MODEL,
  MAX_HISTORY_MESSAGES,
  type ChatMessage,
} from '../services/llmService';

const STORAGE_KEY_BASE_URL = 'lm_studio_base_url';
const STORAGE_KEY_MODEL = 'lm_studio_model';

/** LLM 응답의 마크다운을 제거해 TTS가 자연스럽게 읽도록 변환 */
function textForTts(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\*\*/g, '')
    .replace(/\*/g, '')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/`+([^`]+)`+/g, '$1')
    .replace(/#+\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function LiveCameraChatScreen({ onBack }: { onBack: () => void }) {
  const [baseUrl, setBaseUrl] = useState(DEFAULT_BASE_URL);
  const [model, setModel] = useState(DEFAULT_VISION_MODEL);
  const [transcript, setTranscript] = useState('');
  const [reply, setReply] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const latestTranscriptRef = useRef('');
  const conversationHistory = useRef<ChatMessage[]>([]);
  const cameraRef = useRef<Camera>(null);

  const device = useCameraDevice('back');
  const format = useCameraFormat(device, [
    { videoResolution: { width: 640, height: 480 } },
  ]);
  const { hasPermission, requestPermission } = useCameraPermission();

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

  const captureFrameAndSend = useCallback(
    async (userText: string) => {
      if (!cameraRef.current || !device) {
        Alert.alert('오류', '카메라를 사용할 수 없습니다.');
        return;
      }
      const text = userText.trim();
      if (!text || text === '(인식 실패)') {
        setReply('말씀을 인식하지 못했습니다. 다시 말해 주세요.');
        await initTts();
        Tts.speak('말씀을 인식하지 못했습니다. 다시 말해 주세요.');
        return;
      }

      setIsLoading(true);
      setReply('');
      try {
        const photo = await cameraRef.current.takePhoto({
          flash: 'off',
          enableShutterSound: false,
        });
        const filePath = photo.path.startsWith('file://')
          ? photo.path.replace('file://', '')
          : photo.path;
        const base64 = await RNFS.readFile(filePath, 'base64');

        const resp = await sendChatWithImage(
          text,
          base64,
          'image/jpeg',
          { baseUrl, model },
          conversationHistory.current
        );

        setReply(resp);
        conversationHistory.current = [
          ...conversationHistory.current,
          { role: 'user' as const, content: `[이미지 첨부] ${text}` },
          { role: 'assistant' as const, content: resp },
        ].slice(-MAX_HISTORY_MESSAGES);

        await initTts();
        Tts.speak(textForTts(resp));
      } catch (e) {
        const msg = (e as Error).message;
        setReply(`오류: ${msg}`);
        Alert.alert(
          'LLM 오류',
          'LM Studio에서 비전 모델을 로드했는지 확인하세요.\n\n' + msg
        );
      } finally {
        setIsLoading(false);
      }
    },
    [baseUrl, model, device, initTts]
  );

  const startListening = useCallback(async () => {
    if (!hasPermission) {
      const result = await requestPermission();
      if (!result) {
        Alert.alert('권한 필요', '카메라 권한을 허용해야 합니다.');
        return;
      }
    }
    if (Platform.OS === 'android') {
      try {
        const granted = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
          {
            title: '마이크 권한',
            message: '음성 질문을 위해 마이크 접근이 필요합니다.',
            buttonNeutral: '나중에',
            buttonNegative: '취소',
            buttonPositive: '허용',
          }
        );
        if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
          Alert.alert('권한 필요', '마이크 권한을 허용해야 음성 질문을 사용할 수 있습니다.');
          return;
        }
      } catch {
        Alert.alert('오류', '마이크 권한 요청 실패');
        return;
      }
    }
    setReply('');
    setTranscript('');
    try {
      await Voice.start('ko-KR');
    } catch (e) {
      Alert.alert('음성 인식 오류', (e as Error).message);
    }
  }, [hasPermission, requestPermission]);

  const stopListeningAndSend = useCallback(async () => {
    try {
      await Voice.stop();
    } catch {
      // ignore
    }
    setIsListening(false);
    const text = (latestTranscriptRef.current || transcript).trim();
    await captureFrameAndSend(text);
  }, [transcript, captureFrameAndSend]);

  const sendToLlmRef = useRef(captureFrameAndSend);
  sendToLlmRef.current = captureFrameAndSend;

  useEffect(() => {
    Voice.onSpeechStart = () => {
      setIsListening(true);
      setTranscript('');
      setReply('');
      latestTranscriptRef.current = '';
    };
    Voice.onSpeechEnd = () => setIsListening(false);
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

  if (!device) {
    return (
      <View style={styles.container}>
        <View style={styles.placeholder}>
          <Text style={styles.placeholderText}>카메라를 찾을 수 없습니다.</Text>
          <TouchableOpacity style={styles.backBtn} onPress={onBack}>
            <Text style={styles.backBtnText}>← 돌아가기</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  if (!hasPermission) {
    return (
      <View style={styles.container}>
        <View style={styles.placeholder}>
          <Text style={styles.placeholderText}>실시간 카메라 대화를 위해{'\n'}카메라 권한이 필요합니다.</Text>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={async () => {
              const result = await requestPermission();
              if (!result) {
                Alert.alert('권한 거부', '카메라 권한이 없으면 실시간 대화를 사용할 수 없습니다.');
              }
            }}
          >
            <Text style={styles.backBtnText}>카메라 권한 요청</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.backBtn, styles.backBtnSecondary]}
            onPress={onBack}
          >
            <Text style={styles.backBtnText}>← 돌아가기</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Camera
        ref={cameraRef}
        style={StyleSheet.absoluteFill}
        device={device}
        format={format}
        isActive={true}
        photo={true}
      />

      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtnHeader} onPress={onBack}>
          <Text style={styles.backBtnText}>← 돌아가기</Text>
        </TouchableOpacity>
        <Text style={styles.title}>실시간 카메라 대화</Text>
      </View>

      <ScrollView
        style={styles.overlay}
        contentContainerStyle={styles.overlayContent}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.bubble}>
          <Text style={styles.transcript}>
            {isListening ? (transcript || '듣고 있어요...') : transcript || '—'}
          </Text>
        </View>

        {isLoading && (
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color="#fff" />
            <Text style={styles.loadingText}>답변 생성 중...</Text>
          </View>
        )}

        {reply ? (
          <View style={[styles.bubble, styles.replyBubble]}>
            <Text style={styles.replyText}>{reply}</Text>
          </View>
        ) : null}
      </ScrollView>

      <View style={styles.footer}>
        {!isListening ? (
          <TouchableOpacity
            style={styles.micBtn}
            onPress={startListening}
            disabled={isLoading}
          >
            <Text style={styles.micBtnText}>🎤 질문하기</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity style={styles.stopBtn} onPress={stopListeningAndSend}>
            <Text style={styles.stopBtnText}>캡처 후 전송</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
  },
  placeholder: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#1a1a1a',
    padding: 24,
  },
  placeholderText: {
    color: '#fff',
    fontSize: 16,
    marginBottom: 16,
  },
  header: {
    position: 'absolute',
    top: Platform.OS === 'android' ? 48 : 60,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    zIndex: 10,
  },
  backBtnHeader: {
    paddingVertical: 8,
    paddingRight: 16,
  },
  backBtn: {
    backgroundColor: '#1a73e8',
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 12,
    marginVertical: 8,
  },
  backBtnSecondary: {
    backgroundColor: '#555',
    marginTop: 0,
  },
  backBtnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  title: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '600',
    flex: 1,
  },
  overlay: {
    position: 'absolute',
    bottom: 100,
    left: 16,
    right: 16,
    maxHeight: 200,
  },
  overlayContent: {
    paddingBottom: 16,
  },
  bubble: {
    backgroundColor: 'rgba(0,0,0,0.7)',
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
  },
  replyBubble: {
    backgroundColor: 'rgba(26,115,232,0.9)',
  },
  transcript: {
    fontSize: 15,
    color: '#fff',
  },
  replyText: {
    fontSize: 15,
    color: '#fff',
    lineHeight: 22,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
    gap: 8,
  },
  loadingText: {
    fontSize: 14,
    color: '#fff',
  },
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: 16,
    paddingBottom: Platform.OS === 'android' ? 24 : 40,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  micBtn: {
    backgroundColor: '#1a73e8',
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  micBtnText: {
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
});
