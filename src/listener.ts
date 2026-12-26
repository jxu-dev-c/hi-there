import type { Language } from '../shared/protocol'

// Guest controls follow the language on the invitation, before the phone joins.
// A guest never has to understand the host's interface or authorize microphone access.
type Copy = [waiting: string, live: string,
  paused: string, pause: string, leave: string, ended: string, again: string, mutedMic: string,
  connecting: string, volume: string]

const copy: Record<Language, Copy> = {
  zh: ['已连接，等待对方开始…', '同传中', '已暂停', '暂停', '离开', '收听已结束', '请重新扫描对方手机上的二维码。', '仅接收译音 · 麦克风已关闭', '正在连接…', '译音'],
  en: ['Waiting for the host to start…', 'Live', 'Paused', 'Pause', 'Leave', 'Session ended', 'Scan a new code on the other phone to join again.', 'Listening only · Mic off', 'Connecting…', 'Audio'],
  ja: ['相手が開始するのを待っています…', '通訳中', '一時停止中', '一時停止', '退出', '通訳が終了しました', 'もう一度参加するには、相手のスマホで新しいコードを読み取ってください。', '聞き取り専用 · マイクはオフ', '接続中…', '音声'],
  ko: ['상대방이 시작할 때까지 기다려 주세요…', '통역 중', '일시 정지됨', '일시 정지', '나가기', '통역이 종료되었습니다', '상대방의 휴대폰에서 새 코드를 스캔해 주세요.', '듣기 전용 · 마이크 꺼짐', '연결 중…', '소리'],
  fr: ['En attente du démarrage…', 'En direct', 'En pause', 'Pause', 'Quitter', 'Session terminée', 'Scannez un nouveau code sur l’autre téléphone pour revenir.', 'Écoute seule · Micro coupé', 'Connexion…', 'Audio'],
  es: ['Esperando a que empiece la sesión…', 'En vivo', 'En pausa', 'Pausar', 'Salir', 'Sesión terminada', 'Escanea un nuevo código en el otro teléfono para volver.', 'Solo escucha · Micrófono apagado', 'Conectando…', 'Audio'],
  de: ['Warten auf den Start…', 'Live', 'Pausiert', 'Pause', 'Verlassen', 'Sitzung beendet', 'Scanne einen neuen Code auf dem anderen Handy.', 'Nur zuhören · Mikrofon aus', 'Verbinden…', 'Ton'],
  it: ['In attesa di iniziare…', 'In diretta', 'In pausa', 'Pausa', 'Esci', 'Sessione terminata', 'Scansiona un nuovo codice sull’altro telefono per tornare.', 'Solo ascolto · Microfono spento', 'Connessione…', 'Audio'],
  pt: ['Aguardando o início…', 'Ao vivo', 'Em pausa', 'Pausar', 'Sair', 'Sessão encerrada', 'Leia um novo código no outro celular para voltar.', 'Apenas ouvir · Microfone desligado', 'Conectando…', 'Áudio'],
  hi: ['शुरू होने की प्रतीक्षा है…', 'लाइव', 'रुका हुआ', 'रोकें', 'बाहर जाएँ', 'सत्र समाप्त हुआ', 'फिर से जुड़ने के लिए दूसरे फ़ोन पर नया कोड स्कैन करें।', 'सिर्फ़ सुनें · माइक बंद', 'जुड़ रहा है…', 'आवाज़'],
  ar: ['في انتظار بدء المحادثة…', 'مباشر', 'متوقف مؤقتًا', 'إيقاف مؤقت', 'مغادرة', 'انتهت الجلسة', 'امسح رمزًا جديدًا على الهاتف الآخر للانضمام مجددًا.', 'استماع فقط · الميكروفون مغلق', 'جارٍ الاتصال…', 'الصوت'],
  tr: ['Sohbetin başlaması bekleniyor…', 'Canlı', 'Duraklatıldı', 'Duraklat', 'Ayrıl', 'Oturum sona erdi', 'Tekrar katılmak için diğer telefondaki yeni kodu tara.', 'Yalnızca dinleme · Mikrofon kapalı', 'Bağlanıyor…', 'Ses'],
}

export function listener(language: Language) {
  const [waiting, live, paused, pause, leave, ended, again, mutedMic, connecting, volume] = copy[language]
  return { waiting, live, paused, pause, leave, ended, again, mutedMic, connecting, volume }
}
