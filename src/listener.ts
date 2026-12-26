import type { Language } from '../shared/protocol'

// Both devices use the owner's language for live controls.
type Copy = [waiting: string, live: string, paused: string, pause: string, leave: string, mutedMic: string, volume: string]

const copy: Record<Language, Copy> = {
  zh: ['请在收音机上继续同传', '同传中', '已暂停', '暂停', '离开', '仅接收译音 · 麦克风已关闭', '译音'],
  en: ['Resume on the microphone device.', 'Live', 'Paused', 'Pause', 'Leave', 'Listening only · Mic off', 'Audio'],
  ja: ['マイク側の端末で再開してください', '通訳中', '一時停止中', '一時停止', '退出', '聞き取り専用 · マイクはオフ', '音声'],
  ko: ['마이크 기기에서 재개하세요', '통역 중', '일시 정지됨', '일시 정지', '나가기', '듣기 전용 · 마이크 꺼짐', '소리'],
  fr: ['Reprenez sur l’appareil avec le micro.', 'En direct', 'En pause', 'Pause', 'Quitter', 'Écoute seule · Micro coupé', 'Audio'],
  es: ['Reanuda en el dispositivo con micrófono.', 'En vivo', 'En pausa', 'Pausar', 'Salir', 'Solo escucha · Micrófono apagado', 'Audio'],
  de: ['Am Gerät mit Mikrofon fortsetzen.', 'Live', 'Pausiert', 'Pause', 'Verlassen', 'Nur zuhören · Mikrofon aus', 'Ton'],
  it: ['Riprendi sul dispositivo con il microfono.', 'In diretta', 'In pausa', 'Pausa', 'Esci', 'Solo ascolto · Microfono spento', 'Audio'],
  pt: ['Retome no dispositivo com microfone.', 'Ao vivo', 'Em pausa', 'Pausar', 'Sair', 'Apenas ouvir · Microfone desligado', 'Áudio'],
  hi: ['माइक्रोफ़ोन वाले डिवाइस पर फिर से शुरू करें।', 'लाइव', 'रुका हुआ', 'रोकें', 'बाहर जाएँ', 'सिर्फ़ सुनें · माइक बंद', 'आवाज़'],
  ar: ['تابع على الجهاز المزود بالميكروفون.', 'مباشر', 'متوقف مؤقتًا', 'إيقاف مؤقت', 'مغادرة', 'استماع فقط · الميكروفون مغلق', 'الصوت'],
  tr: ['Mikrofonlu cihazda devam edin.', 'Canlı', 'Duraklatıldı', 'Duraklat', 'Ayrıl', 'Yalnızca dinleme · Mikrofon kapalı', 'Ses'],
}

export function listener(language: Language) {
  const [waiting, live, paused, pause, leave, mutedMic, volume] = copy[language]
  return { waiting, live, paused, pause, leave, mutedMic, volume }
}
