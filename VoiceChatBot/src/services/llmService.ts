/**
 * LM Studio (OpenAI 호환) 로컬 LLM API 클라이언트
 * PC에서 LM Studio 서버 실행 후, 같은 Wi-Fi의 PC IP로 접속
 */

const DEFAULT_BASE_URL = 'http://192.168.0.9:1234';
// const DEFAULT_BASE_URL = 'http://192.168.219.114:1234';

/** 비전(이미지) 지원 모델. 카메라 기능에 필요 */
export const DEFAULT_VISION_MODEL = 'qwen3-vl-4b';

/** 대화 이력 최대 메시지 수 (응답 속도 개선) */
export const MAX_HISTORY_MESSAGES = 10;

/** LLM 최대 생성 토큰 (응답 속도 개선) */
export const DEFAULT_MAX_TOKENS = 256;

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;
};

export interface LlmConfig {
  baseUrl: string;
  /** LM Studio에 로드된 모델 ID. 카메라는 비전 모델(qwen3-vl-4b 등) 필요 */
  model?: string;
}

/**
 * 채팅 완료 요청 (OpenAI 호환 형식)
 * https://platform.openai.com/docs/api-reference/chat/create
 */
async function chatCompletion(
  baseUrl: string,
  messages: ChatMessage[],
  options?: { maxTokens?: number; model?: string }
): Promise<string> {
  const url = `${baseUrl.replace(/\/$/, '')}/v1/chat/completions`;
  const body = {
    model: options?.model ?? 'qwen3-v1-8b',
    messages,
    max_tokens: options?.maxTokens ?? DEFAULT_MAX_TOKENS,
    stream: false,
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`LLM API 오류 (${res.status}): ${text || res.statusText}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string }; content?: string }>;
    error?: { message?: string };
  };

  if (data.error?.message) {
    throw new Error(data.error.message);
  }

  const content = data.choices?.[0]?.message?.content ?? data.choices?.[0]?.content ?? '';
  return content.trim();
}

/**
 * 사용자 메시지로 LLM에 요청하고 응답 텍스트 반환
 * 대화 이력(messages)을 넘기면 컨텍스트 유지
 */
export async function sendChat(
  userMessage: string,
  config: LlmConfig,
  conversationHistory: ChatMessage[] = []
): Promise<string> {
  const baseUrl = config.baseUrl || DEFAULT_BASE_URL;
  const messages: ChatMessage[] = [
    {
      role: 'system',
      content:
        'You are a helpful, friendly assistant. Respond concisely in the same language the user uses. 한국어로 대화할 때는 한국어로 답해 주세요.',
    },
    ...conversationHistory,
    { role: 'user', content: userMessage },
  ];

  return chatCompletion(baseUrl, messages, { model: config.model });
}

/**
 * 비전 지원: 이미지 + 텍스트로 LLM에 요청
 * 이미지는 base64 data URL 형식 (data:image/jpeg;base64,...)
 * qwen3-v1-8b가 비전 지원 시 사용
 */
export async function sendChatWithImage(
  userMessage: string,
  imageBase64: string,
  imageMimeType: 'image/jpeg' | 'image/png' | 'image/webp',
  config: LlmConfig,
  conversationHistory: ChatMessage[] = []
): Promise<string> {
  const baseUrl = config.baseUrl || DEFAULT_BASE_URL;
  const dataUrl = imageBase64.startsWith('data:')
    ? imageBase64
    : `data:${imageMimeType};base64,${imageBase64}`;

  const userContent: ChatMessage['content'] = [
    { type: 'text', text: userMessage },
    { type: 'image_url', image_url: { url: dataUrl } },
  ];

  const messages: ChatMessage[] = [
    {
      role: 'system',
      content:
        'You are a helpful assistant that can see images. Describe what you see concisely. 한국어로 대화할 때는 한국어로 답해 주세요.',
    },
    ...conversationHistory,
    { role: 'user', content: userContent },
  ];

  return chatCompletion(baseUrl, messages, {
    model: config.model ?? DEFAULT_VISION_MODEL,
  });
}

export { DEFAULT_BASE_URL };
