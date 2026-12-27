/** The montage page, and the sentences that changed when the campaign and transcript pages left the site. Merged last. */
const KEYS = ['navMontage', 'moTitle', 'moSub', 'moDrop', 'moDropHint', 'moStart', 'moMine', 'mo1', 'mo2', 'mo3', 'mo4', 'moLand', 'moGo', 'moSay', 'moSign1', 'moSign2', 'moComing', 'moNone', 'signsOn', 'err_MONTAGE_TOO_LONG', 'err_DNS_RESOLUTION_FAILED',
  'logoSub', 'planProSub', 'guideLink', 'err_CLIP_LENGTH', 'faq8', 'faq8a'] as const;
type Row = Record<(typeof KEYS)[number], string>;

export const MONTAGE_DICTIONARY: Record<'ar' | 'en' | 'es' | 'fr' | 'de' | 'tr', Row> = {
  ar: {
    navMontage: 'مونتاج', moTitle: 'مونتاج لفيديو قصير', moSub: 'حط فيديو لشخص بيحكي. الموقع بيقص السكتات، وبيطلّع إشارة جنب الكلمة وقت ما تنحكى، وبيكتب الكلام.',
    moDrop: 'اسحب الفيديو هون أو اضغط لتختاره', moDropHint: 'لحد 5 دقايق. MP4 أو MOV أو WEBM', moStart: 'اعمل المونتاج', moMine: 'آخر مونتاج عملته',
    mo1: 'بيقص السكتات من نص الكلام', mo2: 'إشارات وأيقونات حسب الكلمة اللي بتنحكى', mo3: 'بيقرّب على الوجه عند الجملة المهمة', mo4: 'الكلام مكتوب، والكلمة بتضوّي وقت ما تنحكى',
    moLand: 'عندك فيديو قصير؟ بنعملّه مونتاج.', moGo: 'سجّل وجرّب المونتاج', moSay: 'الفكرة بسيطة، صوّر بجوالك كل يوم', moSign1: 'الفكرة', moSign2: 'كل يوم',
    moComing: 'المونتاج عم ينعمل. بيطلع هون لما يخلص.', moNone: 'لسا ما في مونتاج جاهز.', signsOn: 'إشارات بتطلع حسب الكلام، وتقريب على الوجه', err_DNS_RESOLUTION_FAILED: 'ما قدرنا نوصل للموقع اللي عليه الفيديو هلّق. جرّب كمان دقيقة، أو ارفعه كملف.', err_MONTAGE_TOO_LONG: 'المونتاج لفيديو لحد 5 دقايق. للفيديو الأطول اختار «فيديو جديد» وبنقصّ منه ريلز.',
    logoSub: 'ارفع شعارك وبينحط بزاوية كل ريل جديد.', planProSub: 'للي بينشر كل يوم.', guideLink: 'كيف تختار بداية قوية', err_CLIP_LENGTH: 'طول الريل لازم يكون بين 3 ثواني و5 دقايق.',
    faq8: 'شو الفرق بين «فيديو جديد» و«مونتاج»؟', faq8a: '«فيديو جديد» لحلقة طويلة: بنختار منها أقوى الأجزاء وبنقصّها ريلز. «مونتاج» لفيديو قصير لحد 5 دقايق: بيضل كامل، وبنقصّ منه السكتات وبنحط عليه إشارات حسب الكلام.',
  },
  en: {
    navMontage: 'Montage', moTitle: 'Montage for a short video', moSub: 'Add a video of someone talking. The site cuts the silences, brings up a sign beside a word as it is said, and writes the captions.',
    moDrop: 'Drag the video here or click to choose', moDropHint: 'Up to 5 minutes. MP4, MOV or WEBM', moStart: 'Edit my video', moMine: 'Your latest montages',
    mo1: 'Silences in the middle of the talk are cut', mo2: 'Signs and icons that follow the words', mo3: 'A push toward the face on the line that matters', mo4: 'Captions that light up each word as it is said',
    moLand: 'Got a short video? We edit it for you.', moGo: 'Sign in and try a montage', moSay: 'The idea is simple, film on your phone every day', moSign1: 'The idea', moSign2: 'Every day',
    moComing: 'The montage is being made. It shows up here when it is done.', moNone: 'No montage is ready yet.', signsOn: 'Signs that follow the words, and pushes toward the face', err_DNS_RESOLUTION_FAILED: 'We could not reach the site that holds the video. Try again in a minute, or upload the file.', err_MONTAGE_TOO_LONG: 'A montage takes a video of up to 5 minutes. For a longer one choose “New video” and we cut reels out of it.',
    logoSub: 'Upload your logo and it sits in a corner of every new reel.', planProSub: 'For people who post every day.', guideLink: 'How to pick a strong opening', err_CLIP_LENGTH: 'A reel must be between 3 seconds and 5 minutes long.',
    faq8: 'What is the difference between “New video” and “Montage”?', faq8a: '“New video” is for a long episode: we pick the strongest parts and cut them into reels. “Montage” is for a short video of up to 5 minutes: it stays whole, the silences are cut and signs follow the words.',
  },
  es: {
    navMontage: 'Montaje', moTitle: 'Montaje para un vídeo corto', moSub: 'Añade un vídeo de alguien hablando. El sitio corta los silencios, muestra una señal junto a la palabra cuando se dice y escribe los subtítulos.',
    moDrop: 'Arrastra el vídeo aquí o haz clic para elegirlo', moDropHint: 'Hasta 5 minutos. MP4, MOV o WEBM', moStart: 'Montar mi vídeo', moMine: 'Tus últimos montajes',
    mo1: 'Corta los silencios en medio de la charla', mo2: 'Señales e iconos que siguen las palabras', mo3: 'Un acercamiento a la cara en la frase importante', mo4: 'Subtítulos que iluminan cada palabra al decirla',
    moLand: '¿Tienes un vídeo corto? Te lo montamos.', moGo: 'Entra y prueba el montaje', moSay: 'La idea es simple, graba con tu móvil cada día', moSign1: 'La idea', moSign2: 'Cada día',
    moComing: 'El montaje se está haciendo. Aparecerá aquí al terminar.', moNone: 'Todavía no hay un montaje listo.', signsOn: 'Señales que siguen las palabras y acercamientos a la cara', err_DNS_RESOLUTION_FAILED: 'No pudimos llegar al sitio donde está el vídeo. Prueba en un minuto o sube el archivo.', err_MONTAGE_TOO_LONG: 'El montaje admite vídeos de hasta 5 minutos. Para uno más largo elige «Nuevo vídeo» y sacamos reels.',
    logoSub: 'Sube tu logo y aparecerá en una esquina de cada reel nuevo.', planProSub: 'Para quien publica cada día.', guideLink: 'Cómo elegir un buen comienzo', err_CLIP_LENGTH: 'Un reel debe durar entre 3 segundos y 5 minutos.',
    faq8: '¿Qué diferencia hay entre «Nuevo vídeo» y «Montaje»?', faq8a: '«Nuevo vídeo» es para un episodio largo: elegimos las mejores partes y las cortamos en reels. «Montaje» es para un vídeo corto de hasta 5 minutos: queda entero, sin silencios y con señales que siguen las palabras.',
  },
  fr: {
    navMontage: 'Montage', moTitle: 'Montage d’une vidéo courte', moSub: 'Ajoutez une vidéo de quelqu’un qui parle. Le site coupe les silences, affiche un signe à côté du mot quand il est dit et écrit les sous-titres.',
    moDrop: 'Glissez la vidéo ici ou cliquez pour la choisir', moDropHint: 'Jusqu’à 5 minutes. MP4, MOV ou WEBM', moStart: 'Monter ma vidéo', moMine: 'Vos derniers montages',
    mo1: 'Les silences au milieu de la parole sont coupés', mo2: 'Des signes et des icônes qui suivent les mots', mo3: 'Un rapprochement du visage sur la phrase importante', mo4: 'Des sous-titres qui éclairent chaque mot quand il est dit',
    moLand: 'Une vidéo courte ? On vous la monte.', moGo: 'Se connecter et essayer', moSay: 'L’idée est simple, filmez au téléphone chaque jour', moSign1: 'L’idée', moSign2: 'Chaque jour',
    moComing: 'Le montage est en cours. Il apparaîtra ici une fois prêt.', moNone: 'Aucun montage prêt pour l’instant.', signsOn: 'Des signes qui suivent les mots et des rapprochements du visage', err_DNS_RESOLUTION_FAILED: 'Impossible de joindre le site qui héberge la vidéo. Réessayez dans une minute ou importez le fichier.', err_MONTAGE_TOO_LONG: 'Le montage accepte une vidéo de 5 minutes au plus. Pour une plus longue, choisissez « Nouvelle vidéo » et on en tire des reels.',
    logoSub: 'Importez votre logo, il se place dans un coin de chaque nouveau reel.', planProSub: 'Pour ceux qui publient chaque jour.', guideLink: 'Choisir un bon début', err_CLIP_LENGTH: 'Un reel doit durer entre 3 secondes et 5 minutes.',
    faq8: 'Quelle différence entre « Nouvelle vidéo » et « Montage » ?', faq8a: '« Nouvelle vidéo » sert pour un long épisode : on choisit les meilleurs passages et on en fait des reels. « Montage » sert pour une vidéo de 5 minutes au plus : elle reste entière, sans silences, avec des signes qui suivent les mots.',
  },
  de: {
    navMontage: 'Schnitt', moTitle: 'Schnitt für ein kurzes Video', moSub: 'Füge ein Video hinzu, in dem jemand spricht. Die Seite schneidet Pausen heraus, zeigt ein Zeichen neben dem Wort, sobald es fällt, und schreibt die Untertitel.',
    moDrop: 'Video hierher ziehen oder klicken', moDropHint: 'Bis 5 Minuten. MP4, MOV oder WEBM', moStart: 'Video schneiden', moMine: 'Deine letzten Schnitte',
    mo1: 'Pausen mitten im Gespräch werden geschnitten', mo2: 'Zeichen und Symbole, die den Worten folgen', mo3: 'Näher ans Gesicht beim wichtigen Satz', mo4: 'Untertitel, die jedes gesprochene Wort aufleuchten lassen',
    moLand: 'Ein kurzes Video? Wir schneiden es für dich.', moGo: 'Anmelden und ausprobieren', moSay: 'Die Idee ist einfach, filme jeden Tag mit dem Handy', moSign1: 'Die Idee', moSign2: 'Jeden Tag',
    moComing: 'Der Schnitt läuft. Er erscheint hier, sobald er fertig ist.', moNone: 'Noch kein Schnitt fertig.', signsOn: 'Zeichen, die den Worten folgen, und Nähe zum Gesicht', err_DNS_RESOLUTION_FAILED: 'Die Seite mit dem Video war nicht erreichbar. Versuche es in einer Minute erneut oder lade die Datei hoch.', err_MONTAGE_TOO_LONG: 'Der Schnitt nimmt Videos bis 5 Minuten. Für längere wähle „Neues Video“, dann schneiden wir Reels daraus.',
    logoSub: 'Lade dein Logo hoch, es steht in einer Ecke jedes neuen Reels.', planProSub: 'Für alle, die jeden Tag posten.', guideLink: 'So findest du einen starken Anfang', err_CLIP_LENGTH: 'Ein Reel muss zwischen 3 Sekunden und 5 Minuten lang sein.',
    faq8: 'Was ist der Unterschied zwischen „Neues Video“ und „Schnitt“?', faq8a: '„Neues Video“ ist für eine lange Folge: Wir wählen die stärksten Stellen und machen Reels daraus. „Schnitt“ ist für ein kurzes Video bis 5 Minuten: Es bleibt ganz, ohne Pausen und mit Zeichen, die den Worten folgen.',
  },
  tr: {
    navMontage: 'Montaj', moTitle: 'Kısa video için montaj', moSub: 'Konuşan birinin videosunu ekle. Site sessizlikleri keser, kelime söylendiğinde yanında bir işaret çıkarır ve altyazıyı yazar.',
    moDrop: 'Videoyu buraya sürükle ya da seçmek için tıkla', moDropHint: 'En fazla 5 dakika. MP4, MOV ya da WEBM', moStart: 'Montajı yap', moMine: 'Son montajların',
    mo1: 'Konuşmanın ortasındaki sessizlikler kesilir', mo2: 'Kelimeleri izleyen işaretler ve simgeler', mo3: 'Önemli cümlede yüze yaklaşma', mo4: 'Söylenen her kelimeyi aydınlatan altyazı',
    moLand: 'Kısa bir videon mu var? Montajını biz yapalım.', moGo: 'Giriş yap ve dene', moSay: 'Fikir basit, her gün telefonunla çek', moSign1: 'Fikir', moSign2: 'Her gün',
    moComing: 'Montaj yapılıyor. Bitince burada görünecek.', moNone: 'Henüz hazır montaj yok.', signsOn: 'Kelimeleri izleyen işaretler ve yüze yaklaşma', err_DNS_RESOLUTION_FAILED: 'Videonun bulunduğu siteye ulaşamadık. Bir dakika sonra dene ya da dosyayı yükle.', err_MONTAGE_TOO_LONG: 'Montaj en fazla 5 dakikalık video alır. Daha uzunu için “Yeni video”yu seç, ondan reels keselim.',
    logoSub: 'Logonu yükle, her yeni reels’in köşesinde dursun.', planProSub: 'Her gün paylaşanlar için.', guideLink: 'Güçlü bir başlangıç nasıl seçilir', err_CLIP_LENGTH: 'Bir reels 3 saniye ile 5 dakika arasında olmalı.',
    faq8: '“Yeni video” ile “Montaj” arasındaki fark ne?', faq8a: '“Yeni video” uzun bir bölüm içindir: en güçlü yerleri seçip reels yaparız. “Montaj” en fazla 5 dakikalık kısa bir video içindir: video bütün kalır, sessizlikler kesilir ve işaretler kelimeleri izler.',
  },
};
