import type { SupportedUiLocale } from '../../../src/shared/i18n/ui-locale'

/**
 * Translations of the strings this fork adds, kept out of i18n/locales/*.json so a release that
 * adds keys next to ours never conflicts. English is the inline default at each call site.
 * A key the served catalog does carry wins over this table (see use-fork-translation.ts).
 */
export const FORK_LOCALE_TEXT: Partial<
  Record<SupportedUiLocale, Readonly<Record<string, string>>>
> = {
  de: {
    'hostScreen.keyCommands.openWorkspace': 'Workspace {{n}}',
    'hostScreen.keyCommands.searchWorkspaces': 'Workspaces durchsuchen',
    'session.useNativeChatDictation.stoppedAfterQuiet': 'Gestoppt, weil du still warst',
    'session.keyCommands.closeTab': 'Tab schließen',
    'session.keyCommands.selectTab': 'Tab {{n}}',
    'settings.voiceAutoStop.heading': 'WENN DU AUFHÖRST ZU SPRECHEN',
    'settings.voiceAutoStop.stopTitle': 'Stoppen, wenn ich still werde',
    'settings.voiceAutoStop.stopSubtitle':
      'Ein Diktat im Tippmodus endet nach etwa 1,6 Sekunden Stille von selbst.',
    'settings.voiceAutoStop.sendTitle': 'Nach dem Stoppen senden',
    'settings.voiceAutoStop.sendSubtitle':
      'Sendet die Nachricht, sobald das Diktat von selbst endete und der Text im Feld steht.'
  },
  es: {
    'hostScreen.keyCommands.openWorkspace': 'Espacio de trabajo {{n}}',
    'hostScreen.keyCommands.searchWorkspaces': 'Buscar espacios de trabajo',
    'session.useNativeChatDictation.stoppedAfterQuiet': 'Detenido al quedarte en silencio',
    'session.keyCommands.closeTab': 'Cerrar pestaña',
    'session.keyCommands.selectTab': 'Pestaña {{n}}',
    'settings.voiceAutoStop.heading': 'CUANDO DEJAS DE HABLAR',
    'settings.voiceAutoStop.stopTitle': 'Detener cuando me quede en silencio',
    'settings.voiceAutoStop.stopSubtitle':
      'Un dictado en modo toque termina solo tras unos 1,6 segundos de silencio.',
    'settings.voiceAutoStop.sendTitle': 'Enviar al detenerse',
    'settings.voiceAutoStop.sendSubtitle':
      'Envía el mensaje cuando el dictado terminó solo y su texto ya está en el cuadro.'
  },
  fr: {
    'hostScreen.keyCommands.openWorkspace': 'Espace de travail {{n}}',
    'hostScreen.keyCommands.searchWorkspaces': 'Rechercher des espaces de travail',
    'session.useNativeChatDictation.stoppedAfterQuiet': 'Arrêté, vous avez cessé de parler',
    'session.keyCommands.closeTab': "Fermer l'onglet",
    'session.keyCommands.selectTab': 'Onglet {{n}}',
    'settings.voiceAutoStop.heading': 'QUAND VOUS ARRÊTEZ DE PARLER',
    'settings.voiceAutoStop.stopTitle': 'Arrêter quand je me tais',
    'settings.voiceAutoStop.stopSubtitle':
      'Une dictée en mode toucher se termine d’elle-même après environ 1,6 seconde de silence.',
    'settings.voiceAutoStop.sendTitle': 'Envoyer après l’arrêt',
    'settings.voiceAutoStop.sendSubtitle':
      'Envoie le message quand la dictée s’est arrêtée d’elle-même et que son texte est dans le champ.'
  },
  ja: {
    'hostScreen.keyCommands.openWorkspace': 'ワークスペース {{n}}',
    'hostScreen.keyCommands.searchWorkspaces': 'ワークスペースを検索',
    'session.useNativeChatDictation.stoppedAfterQuiet': '話が止まったため停止しました',
    'session.keyCommands.closeTab': 'タブを閉じる',
    'session.keyCommands.selectTab': 'タブ {{n}}',
    'settings.voiceAutoStop.heading': '話し終えたとき',
    'settings.voiceAutoStop.stopTitle': '静かになったら停止',
    'settings.voiceAutoStop.stopSubtitle':
      'タップモードの音声入力は、約1.6秒の無音で自動的に終了します。',
    'settings.voiceAutoStop.sendTitle': '停止後に送信',
    'settings.voiceAutoStop.sendSubtitle':
      '音声入力が自動で終了し、入力欄に文字が入ったらメッセージを送信します。'
  },
  ko: {
    'settings.deviceName.title': '이 기기 이름',
    'settings.deviceName.footer': '이 폰과 연결된 컴퓨터에 표시돼요. 비워 두면 시스템 이름을 써요.',
    'settings.deviceName.limit': '최대 {{n}}자',
    'settings.onDeviceSpeech.heading': '폰 받아쓰기 (시험)',
    'settings.onDeviceSpeech.prewarmTitle': '인식기 미리 준비',
    'settings.onDeviceSpeech.prewarmSubtitle':
      '마이크가 보이거나 입력창을 누르면 폰 인식기를 미리 불러와서 바로 시작해요. 마이크와 오디오는 누를 때까지 꺼져 있어요.',
    'settings.onDeviceSpeech.pushTitle': '들리는 대로 바로 보내기',
    'settings.onDeviceSpeech.pushSubtitle':
      '인식한 글자를 다음 확인까지 기다리지 않고 바로 화면에 보내요.',
    'settings.onDeviceSpeech.fastFinishTitle': '빠른 끝맺음',
    'settings.onDeviceSpeech.fastFinishSubtitle':
      '멈춘 뒤 마지막 결과를 최대 1.5초만 기다리고, 그때까지 들린 글자로 마무리해요.',
    'settings.onDeviceSpeech.hintsTitle': '인식기에 용어 힌트',
    'settings.onDeviceSpeech.hintsSubtitle':
      '컴퓨터 용어 사전에서 최대 100개를 폰 인식기에 알려 줘요. Apple 문서에는 받아쓰기 모델에서의 효과만 나와 있어요.',
    'settings.onDeviceSpeech.appliesNext': '바꾼 값은 다음 받아쓰기부터 적용돼요.',
    'settings.voiceAudioTuning.heading': '받아쓰기 오디오 (시험)',
    'settings.voiceAudioTuning.micModeTitle': '마이크 모드',
    'settings.voiceAudioTuning.micModeSubtitle': '선택: {{preferred}} · 지금: {{active}}',
    'settings.voiceAudioTuning.micModeHint': '음성 분리가 아니에요. 눌러서 바꿔요.',
    'settings.voiceAudioTuning.micModeChange': '변경',
    'settings.voiceAudioTuning.modeVoiceIsolation': '음성 분리',
    'settings.voiceAudioTuning.modeWideSpectrum': '와이드 스펙트럼',
    'settings.voiceAudioTuning.modeStandard': '표준',
    'settings.voiceAudioTuning.vpOnHandsFreeTitle': '차 블루투스 마이크에 음성 처리',
    'settings.voiceAudioTuning.vpOnHandsFreeSubtitle':
      '켜면 차에서도 음성 분리 모드가 적용돼요. 예전 빌드에서는 차가 통화와 미디어를 여러 번 오갔어요.',
    'settings.voiceAudioTuning.vpBeforeActivationTitle': '연결 전에 한 번에 설정',
    'settings.voiceAudioTuning.vpBeforeActivationSubtitle':
      '차 연결을 열기 전에 음성 처리를 켜서 한 단계로 정해요. 끄면 연결이 자리 잡은 뒤에 켜요.',
    'settings.voiceAudioTuning.vpOnOtherInputsTitle': '다른 마이크에 음성 처리',
    'settings.voiceAudioTuning.vpOnOtherInputsSubtitle':
      '폰·유선 마이크의 소음 억제와 자동 음량이에요.',
    'settings.voiceAudioTuning.phoneMicTitle': '차에서도 폰 마이크 사용',
    'settings.voiceAudioTuning.phoneMicSubtitle':
      '블루투스 핸즈프리가 연결돼 있어도 폰 마이크로 녹음해요. 차는 미디어 모드 그대로라 음악이 계속 나와요.',
    'settings.voiceAudioTuning.zeroFallbackTitle': '무음이면 폰 마이크로 전환',
    'settings.voiceAudioTuning.zeroFallbackSubtitle':
      '차 마이크가 처음 1초 동안 완전히 무음이면 이번 녹음만 폰 마이크로 이어가요.',
    'settings.voiceAudioTuning.appliesNext': '바꾼 값은 다음 녹음부터 적용돼요.',
    'hostScreen.keyCommands.openWorkspace': '워크스페이스 {{n}}',
    'hostScreen.keyCommands.searchWorkspaces': '워크스페이스 검색',
    'session.useNativeChatDictation.stoppedAfterQuiet': '말이 멈춰서 중지했습니다',
    'session.keyCommands.closeTab': '탭 닫기',
    'session.keyCommands.selectTab': '탭 {{n}}',
    'settings.voiceAutoStop.heading': '말을 멈췄을 때',
    'settings.voiceAutoStop.stopTitle': '조용해지면 중지',
    'settings.voiceAutoStop.stopSubtitle':
      '탭 모드 받아쓰기가 약 1.6초 동안 조용하면 스스로 끝납니다.',
    'settings.voiceAutoStop.sendTitle': '중지 후 바로 전송',
    'settings.voiceAutoStop.sendSubtitle':
      '받아쓰기가 스스로 끝나고 내용이 입력창에 들어가면 메시지를 보냅니다.'
  },
  pt: {
    'hostScreen.keyCommands.openWorkspace': 'Espaço de trabalho {{n}}',
    'hostScreen.keyCommands.searchWorkspaces': 'Pesquisar espaços de trabalho',
    'session.useNativeChatDictation.stoppedAfterQuiet': 'Parado porque você ficou em silêncio',
    'session.keyCommands.closeTab': 'Fechar aba',
    'session.keyCommands.selectTab': 'Aba {{n}}',
    'settings.voiceAutoStop.heading': 'QUANDO VOCÊ PARA DE FALAR',
    'settings.voiceAutoStop.stopTitle': 'Parar quando eu ficar em silêncio',
    'settings.voiceAutoStop.stopSubtitle':
      'Um ditado no modo toque termina sozinho após cerca de 1,6 segundo de silêncio.',
    'settings.voiceAutoStop.sendTitle': 'Enviar após parar',
    'settings.voiceAutoStop.sendSubtitle':
      'Envia a mensagem quando o ditado terminou sozinho e o texto já está na caixa.'
  },
  ru: {
    'hostScreen.keyCommands.openWorkspace': 'Рабочая область {{n}}',
    'hostScreen.keyCommands.searchWorkspaces': 'Поиск рабочих областей',
    'session.useNativeChatDictation.stoppedAfterQuiet': 'Остановлено: вы замолчали',
    'session.keyCommands.closeTab': 'Закрыть вкладку',
    'session.keyCommands.selectTab': 'Вкладка {{n}}',
    'settings.voiceAutoStop.heading': 'КОГДА ВЫ ПЕРЕСТАЁТЕ ГОВОРИТЬ',
    'settings.voiceAutoStop.stopTitle': 'Останавливать, когда я замолчу',
    'settings.voiceAutoStop.stopSubtitle':
      'Диктовка в режиме касания сама завершается примерно через 1,6 секунды тишины.',
    'settings.voiceAutoStop.sendTitle': 'Отправлять после остановки',
    'settings.voiceAutoStop.sendSubtitle':
      'Отправляет сообщение, когда диктовка завершилась сама и текст уже в поле.'
  },
  tr: {
    'hostScreen.keyCommands.openWorkspace': 'Çalışma alanı {{n}}',
    'hostScreen.keyCommands.searchWorkspaces': 'Çalışma alanlarını ara',
    'session.useNativeChatDictation.stoppedAfterQuiet': 'Sustuğunuz için durduruldu',
    'session.keyCommands.closeTab': 'Sekmeyi kapat',
    'session.keyCommands.selectTab': 'Sekme {{n}}',
    'settings.voiceAutoStop.heading': 'KONUŞMAYI BIRAKTIĞINIZDA',
    'settings.voiceAutoStop.stopTitle': 'Sustuğumda durdur',
    'settings.voiceAutoStop.stopSubtitle':
      'Dokunma modundaki dikte yaklaşık 1,6 saniyelik sessizlikten sonra kendiliğinden biter.',
    'settings.voiceAutoStop.sendTitle': 'Durduktan sonra gönder',
    'settings.voiceAutoStop.sendSubtitle':
      'Dikte kendiliğinden bittiğinde ve metin kutuya girdiğinde mesajı gönderir.'
  },
  'zh-Hant': {
    'hostScreen.keyCommands.openWorkspace': '工作區 {{n}}',
    'hostScreen.keyCommands.searchWorkspaces': '搜尋工作區',
    'session.useNativeChatDictation.stoppedAfterQuiet': '偵測到停止說話，已停止',
    'session.keyCommands.closeTab': '關閉分頁',
    'session.keyCommands.selectTab': '分頁 {{n}}',
    'settings.voiceAutoStop.heading': '說完話時',
    'settings.voiceAutoStop.stopTitle': '安靜後停止',
    'settings.voiceAutoStop.stopSubtitle': '點按模式的聽寫在約 1.6 秒無聲後會自動結束。',
    'settings.voiceAutoStop.sendTitle': '停止後傳送',
    'settings.voiceAutoStop.sendSubtitle': '聽寫自動結束且內容已進入輸入框後，傳送訊息。'
  },
  zh: {
    'hostScreen.keyCommands.openWorkspace': '工作区 {{n}}',
    'hostScreen.keyCommands.searchWorkspaces': '搜索工作区',
    'session.useNativeChatDictation.stoppedAfterQuiet': '检测到停止说话，已停止',
    'session.keyCommands.closeTab': '关闭标签页',
    'session.keyCommands.selectTab': '标签页 {{n}}',
    'settings.voiceAutoStop.heading': '说完话时',
    'settings.voiceAutoStop.stopTitle': '安静后停止',
    'settings.voiceAutoStop.stopSubtitle': '点按模式的听写在约 1.6 秒无声后会自动结束。',
    'settings.voiceAutoStop.sendTitle': '停止后发送',
    'settings.voiceAutoStop.sendSubtitle': '听写自动结束且内容已进入输入框后，发送消息。'
  }
}
