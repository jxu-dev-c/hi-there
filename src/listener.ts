import type { Language } from '../shared/protocol'

// Guest controls follow the language on the invitation, before the phone joins.
// A guest never has to understand the host's interface or authorize microphone access.
type Copy = [title: string, instruction: string, join: string, waiting: string, live: string,
  paused: string, pause: string, leave: string, ended: string, again: string, mutedMic: string,
  connecting: string, volume: string]

const copy: Record<Language, Copy> = {
  zh: ['加入对话', '戴上耳机收听翻译。这台手机不会开启麦克风。', '加入收听', '已连接，等待对方开始…', '同传中', '已暂停', '暂停', '离开', '收听已结束', '请重新扫描对方手机上的二维码。', '仅接收译音 · 麦克风已关闭', '正在连接…', '译音'],
  en: ['Join the conversation', 'Put on your headphones to hear the translation. Your microphone stays off.', 'Join', 'Waiting for the host to start…', 'Live', 'Paused', 'Pause', 'Leave', 'Session ended', 'Scan a new code on the other phone to join again.', 'Listening only · Mic off', 'Connecting…', 'Audio'],
  ja: ['会話に参加', 'イヤホンで翻訳を聞けます。この端末のマイクはオフのままです。', '参加する', '相手が開始するのを待っています…', '通訳中', '一時停止中', '一時停止', '退出', '通訳が終了しました', 'もう一度参加するには、相手のスマホで新しいコードを読み取ってください。', '聞き取り専用 · マイクはオフ', '接続中…', '音声'],
  ko: ['대화 참여', '이어폰을 끼고 통역을 들으세요. 이 기기의 마이크는 꺼져 있습니다.', '참여', '상대방이 시작할 때까지 기다려 주세요…', '통역 중', '일시 정지됨', '일시 정지', '나가기', '통역이 종료되었습니다', '상대방의 휴대폰에서 새 코드를 스캔해 주세요.', '듣기 전용 · 마이크 꺼짐', '연결 중…', '소리'],
  fr: ['Rejoindre la conversation', 'Mettez vos écouteurs pour entendre la traduction. Votre micro reste coupé.', 'Rejoindre', 'En attente du démarrage…', 'En direct', 'En pause', 'Pause', 'Quitter', 'Session terminée', 'Scannez un nouveau code sur l’autre téléphone pour revenir.', 'Écoute seule · Micro coupé', 'Connexion…', 'Audio'],
  es: ['Únete a la conversación', 'Ponte los auriculares para escuchar la traducción. Tu micrófono seguirá apagado.', 'Unirme', 'Esperando a que empiece la sesión…', 'En vivo', 'En pausa', 'Pausar', 'Salir', 'Sesión terminada', 'Escanea un nuevo código en el otro teléfono para volver.', 'Solo escucha · Micrófono apagado', 'Conectando…', 'Audio'],
  de: ['Am Gespräch teilnehmen', 'Setze deine Kopfhörer auf, um die Übersetzung zu hören. Dein Mikrofon bleibt aus.', 'Teilnehmen', 'Warten auf den Start…', 'Live', 'Pausiert', 'Pause', 'Verlassen', 'Sitzung beendet', 'Scanne einen neuen Code auf dem anderen Handy.', 'Nur zuhören · Mikrofon aus', 'Verbinden…', 'Ton'],
  it: ['Partecipa alla conversazione', 'Indossa gli auricolari per ascoltare la traduzione. Il microfono rimane spento.', 'Partecipa', 'In attesa di iniziare…', 'In diretta', 'In pausa', 'Pausa', 'Esci', 'Sessione terminata', 'Scansiona un nuovo codice sull’altro telefono per tornare.', 'Solo ascolto · Microfono spento', 'Connessione…', 'Audio'],
  pt: ['Entre na conversa', 'Coloque os fones para ouvir a tradução. Seu microfone ficará desligado.', 'Entrar', 'Aguardando o início…', 'Ao vivo', 'Em pausa', 'Pausar', 'Sair', 'Sessão encerrada', 'Leia um novo código no outro celular para voltar.', 'Apenas ouvir · Microfone desligado', 'Conectando…', 'Áudio'],
  hi: ['बातचीत में शामिल हों', 'अनुवाद सुनने के लिए ईयरफ़ोन लगाएँ। आपका माइक्रोफ़ोन बंद रहेगा।', 'शामिल हों', 'शुरू होने की प्रतीक्षा है…', 'लाइव', 'रुका हुआ', 'रोकें', 'बाहर जाएँ', 'सत्र समाप्त हुआ', 'फिर से जुड़ने के लिए दूसरे फ़ोन पर नया कोड स्कैन करें।', 'सिर्फ़ सुनें · माइक बंद', 'जुड़ रहा है…', 'आवाज़'],
  ar: ['انضم إلى المحادثة', 'ضع سماعات الأذن لسماع الترجمة. سيبقى الميكروفون مغلقًا.', 'انضمام', 'في انتظار بدء المحادثة…', 'مباشر', 'متوقف مؤقتًا', 'إيقاف مؤقت', 'مغادرة', 'انتهت الجلسة', 'امسح رمزًا جديدًا على الهاتف الآخر للانضمام مجددًا.', 'استماع فقط · الميكروفون مغلق', 'جارٍ الاتصال…', 'الصوت'],
  tr: ['Sohbete katıl', 'Çeviriyi dinlemek için kulaklığını tak. Mikrofonun kapalı kalacak.', 'Katıl', 'Sohbetin başlaması bekleniyor…', 'Canlı', 'Duraklatıldı', 'Duraklat', 'Ayrıl', 'Oturum sona erdi', 'Tekrar katılmak için diğer telefondaki yeni kodu tara.', 'Yalnızca dinleme · Mikrofon kapalı', 'Bağlanıyor…', 'Ses'],
}

export function listener(language: Language) {
  const [title, instruction, join, waiting, live, paused, pause, leave, ended, again, mutedMic, connecting, volume] = copy[language]
  return { title, instruction, join, waiting, live, paused, pause, leave, ended, again, mutedMic, connecting, volume }
}
