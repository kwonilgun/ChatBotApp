/**
 * 음성 대화 앱: STT → 로컬 LLM (LM Studio) → TTS
 * 실시간 카메라 대화 모드 지원
 * @format
 */

import React, { useState } from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { VoiceChatScreen } from './src/screens/VoiceChatScreen';
import { LiveCameraChatScreen } from './src/screens/LiveCameraChatScreen';

function App() {
  const [screen, setScreen] = useState<'voice' | 'liveCamera'>('voice');

  return (
    <SafeAreaProvider>
      <StatusBar
        barStyle={screen === 'liveCamera' ? 'light-content' : 'dark-content'}
        backgroundColor={screen === 'liveCamera' ? '#000' : '#fff'}
      />
      {screen === 'voice' ? (
        <VoiceChatScreen onEnterLiveCamera={() => setScreen('liveCamera')} />
      ) : (
        <LiveCameraChatScreen onBack={() => setScreen('voice')} />
      )}
    </SafeAreaProvider>
  );
}

export default App;
