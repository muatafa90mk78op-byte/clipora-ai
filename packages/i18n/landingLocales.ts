/** The first page since December 28, 2026, its menu, and the filters above a project's reels. Merged last.
 *  One line per text: Arabic, English, Spanish, French, German, Turkish. */
const LANGS = ['ar', 'en', 'es', 'fr', 'de', 'tr'] as const;
type Lang = (typeof LANGS)[number];

export const LANDING_TEXTS: Record<string, readonly [string, string, string, string, string, string]> = {
  tagline: ['عندك فيديو طويل؟ حوّله إلى ريلز جاهزة للنشر بالذكاء الاصطناعي.', 'Got a long video? Turn it into reels ready to post, with AI.', '¿Tienes un vídeo largo? Conviértelo en reels listos para publicar, con IA.', 'Une longue vidéo ? Faites-en des reels prêts à publier, avec l’IA.', 'Ein langes Video? Mach daraus mit KI Reels, die du gleich posten kannst.', 'Uzun bir videon mu var? Yapay zekâyla paylaşıma hazır reelslere dönüştür.'],
  taglineMark: ['حوّله إلى ريلز جاهزة للنشر بالذكاء الاصطناعي.', 'Turn it into reels ready to post, with AI.', 'Conviértelo en reels listos para publicar, con IA.', 'Faites-en des reels prêts à publier, avec l’IA.', 'Mach daraus mit KI Reels, die du gleich posten kannst.', 'Yapay zekâyla paylaşıma hazır reelslere dönüştür.'],
  landingLead: ['قصريل يقرأ الفيديو كاملًا، يكتشف أقوى اللحظات، يقص المقاطع تلقائيًا، ويضيف الترجمة والكلمات المتزامنة. وأنت تختار ما يستحق النشر.', 'Qasreel reads the whole video, finds the strongest moments, cuts the clips by itself and adds translation and captions in time with the speech. You choose what is worth posting.', 'Qasreel lee el vídeo entero, encuentra los mejores momentos, corta los clips solo y añade traducción y subtítulos al ritmo de la voz. Tú eliges qué merece publicarse.', 'Qasreel lit toute la vidéo, repère les moments les plus forts, coupe les extraits tout seul et ajoute la traduction et les sous-titres au rythme de la voix. Vous choisissez ce qui mérite d’être publié.', 'Qasreel liest das ganze Video, findet die stärksten Momente, schneidet die Clips von selbst und ergänzt Übersetzung und Untertitel im Takt der Sprache. Du entscheidest, was gepostet wird.', 'Qasreel videonun tamamını okur, en güçlü anları bulur, klipleri kendi keser, çeviriyi ve konuşmayla eşzamanlı altyazıyı ekler. Neyin paylaşılacağını sen seçersin.'],

  navHow: ['كيف يعمل؟', 'How it works', 'Cómo funciona', 'Comment ça marche', 'So geht’s', 'Nasıl çalışır'],
  navFeat: ['المميزات', 'Features', 'Funciones', 'Fonctions', 'Funktionen', 'Özellikler'],
  navFaq: ['الأسئلة الشائعة', 'Questions', 'Preguntas', 'Vos questions', 'Fragen', 'Sorular'],
  navTry: ['جرّب مجانًا', 'Try it free', 'Probar gratis', 'Essai gratuit', 'Gratis testen', 'Ücretsiz dene'],
  navMenu: ['القائمة', 'Menu', 'Menú', 'Le menu', 'Menü', 'Menü'],
  loginNav: ['تسجيل الدخول', 'Sign in', 'Entrar', 'Connexion', 'Anmelden', 'Giriş yap'],

  ubDrop: ['اسحب الفيديو هنا أو اختر ملفًا من جهازك', 'Drag your video here or choose a file', 'Arrastra tu vídeo aquí o elige un archivo', 'Glissez votre vidéo ici ou choisissez un fichier', 'Zieh dein Video hierher oder wähle eine Datei', 'Videonu buraya sürükle ya da bir dosya seç'],
  ubGo: ['ارفع فيديو وابدأ', 'Upload a video and start', 'Sube un vídeo y empieza', 'Importer une vidéo', 'Video hochladen und starten', 'Video yükle ve başla'],
  ubFree: ['بدون تسجيل. جرّب فيديو قصيرًا الآن', 'No sign-up. Try a short video now', 'Sin registro. Prueba un vídeo corto ahora', 'Sans inscription. Essayez une vidéo courte', 'Ohne Anmeldung. Teste jetzt ein kurzes Video', 'Kayıt yok. Şimdi kısa bir video dene'],
  ubLimit: ['لحد {m} دقيقة و{size}، وبتاخذ لحد {r}.', 'Up to {m} minutes and {size}. You get up to {r} reels.', 'Hasta {m} minutos y {size}. Recibes hasta {r} reels.', 'Jusqu’à {m} minutes et {size}. Vous recevez jusqu’à {r} reels.', 'Bis {m} Minuten und {size}. Du bekommst bis zu {r} Reels.', 'En fazla {m} dakika ve {size}. En çok {r} reels alırsın.'],
  ubLink: ['أو الصق رابط Google Drive أو Dropbox', 'Or paste a Google Drive or Dropbox link', 'O pega un enlace de Google Drive o Dropbox', 'Ou collez un lien Google Drive ou Dropbox', 'Oder füge einen Link von Google Drive oder Dropbox ein', 'Ya da Google Drive veya Dropbox linki yapıştır'],
  ubMine: ['تجربتك لسا موجودة', 'Your try-out is still here', 'Tu prueba sigue aquí', 'Votre essai est toujours là', 'Dein Test ist noch da', 'Denemen hâlâ burada'],
  ubFull: ['سجّل دخول وابدأ', 'Sign in and start', 'Entra y empieza', 'Connectez-vous et commencez', 'Anmelden und starten', 'Giriş yap ve başla'],

  tr1: ['بدون علامة مائية', 'No watermark', 'Sin marca de agua', 'Sans filigrane', 'Kein Wasserzeichen', 'Filigran yok'],
  tr2: ['يدعم العربية', 'Arabic built in', 'También en árabe', 'L’arabe est pris en charge', 'Auch auf Arabisch', 'Arapça desteği'],
  tr3: ['ملفات التجربة بتنحذف بعد {h} ساعة', 'Try-out files deleted after {h} hours', 'Los archivos de prueba se borran a las {h} horas', 'Fichiers d’essai supprimés après {h} heures', 'Testdateien werden nach {h} Stunden gelöscht', 'Deneme dosyaları {h} saat sonra silinir'],
  tr4: ['MP4 جاهز للنشر', 'MP4, ready to post', 'MP4 listo para publicar', 'MP4 prêt à publier', 'MP4, fertig zum Posten', 'Paylaşıma hazır MP4'],

  dmTitle: ['هيك بيشوف قصريل الفيديو تبعك', 'This is how Qasreel sees your video', 'Así ve Qasreel tu vídeo', 'Voici comment Qasreel voit votre vidéo', 'So sieht Qasreel dein Video', 'Qasreel videonu böyle görür'],
  dmSub: ['اضغط على أي مقطع، وشوف وين كان بالفيديو وليش انختار.', 'Press any clip to see where it was in the video and why it was picked.', 'Pulsa un clip para ver dónde estaba en el vídeo y por qué se eligió.', 'Touchez un extrait pour voir où il était et pourquoi il a été choisi.', 'Tippe auf einen Clip und sieh, wo er im Video lag und warum er gewählt wurde.', 'Bir klibe bas, videoda nerede olduğunu ve neden seçildiğini gör.'],
  dmFile: ['حلقة كاملة', 'Full episode', 'Episodio completo', 'Épisode complet', 'Ganze Folge', 'Tam bölüm'],
  dmClips: ['المقاطع المقترحة', 'Suggested clips', 'Clips sugeridos', 'Extraits proposés', 'Vorgeschlagene Clips', 'Önerilen klipler'],
  dmText: ['نص الفيديو', 'Transcript', 'Transcripción', 'Transcription', 'Transkript', 'Metin'],
  dmExport: ['تصدير الريل', 'Export the reel', 'Exportar el reel', 'Exporter le reel', 'Reel exportieren', 'Reelsi dışa aktar'],
  dmExported: ['هذا مثال. ارفع فيديو إلك وبتاخذ ريلزك.', 'This is an example. Upload your own video and get your reels.', 'Es un ejemplo. Sube tu vídeo y recibe tus reels.', 'C’est un exemple. Importez votre vidéo pour avoir vos reels.', 'Das ist ein Beispiel. Lade dein Video hoch und hol dir deine Reels.', 'Bu bir örnek. Kendi videonu yükle, reelslerini al.'],
  dmBy: ['على شو بيعتمد الذكاء الاصطناعي لما يختار؟', 'What does the AI look at when it picks?', '¿En qué se fija la IA al elegir?', 'Sur quoi l’IA se base-t-elle ?', 'Worauf achtet die KI bei der Auswahl?', 'Yapay zekâ seçerken neye bakar?'],
  cr1: ['بداية بتمسك من أول جملة', 'An opening that holds from the first line', 'Un inicio que atrapa desde la primera frase', 'Un début qui accroche dès la première phrase', 'Ein Einstieg, der ab dem ersten Satz fesselt', 'İlk cümleden tutan bir başlangıç'],
  cr2: ['فكرة كاملة من أولها لآخرها', 'A complete idea, start to finish', 'Una idea completa de principio a fin', 'Une idée complète du début à la fin', 'Ein vollständiger Gedanke', 'Baştan sona tam bir fikir'],
  cr3: ['كلام واضح ومفهوم', 'Clear, easy speech', 'Palabras claras', 'Des paroles claires', 'Klare, verständliche Sprache', 'Açık ve anlaşılır konuşma'],
  cr4: ['بينفهم لحاله بدون باقي الفيديو', 'Makes sense without the rest of the video', 'Se entiende sin el resto del vídeo', 'Se comprend sans le reste de la vidéo', 'Versteht man ohne den Rest des Videos', 'Videonun kalanı olmadan anlaşılır'],

  twTitle: ['طويل أو قصير، إلك مكان', 'Long or short, both have a place', 'Largo o corto, los dos tienen su sitio', 'Longue ou courte, chacune a sa place', 'Lang oder kurz, beides passt', 'Uzun ya da kısa, ikisine de yer var'],
  twLong: ['فيديو طويل بيصير ريلز', 'A long video becomes reels', 'Un vídeo largo se vuelve reels', 'Une longue vidéo devient des reels', 'Aus einem langen Video werden Reels', 'Uzun video reelslere dönüşür'],
  twLongSub: ['حلقة بودكاست أو محاضرة أو بث. بنطلّع منها أقوى اللحظات، وكل لحظة ريل لحالها.', 'A podcast episode, a lecture or a stream. We pull out the strongest moments, each one its own reel.', 'Un pódcast, una charla o un directo. Sacamos los mejores momentos, cada uno en su reel.', 'Un podcast, un cours ou un live. On en tire les moments les plus forts, un reel pour chacun.', 'Eine Podcastfolge, ein Vortrag oder ein Stream. Wir holen die stärksten Momente heraus, jeder wird ein eigenes Reel.', 'Podcast, ders ya da canlı yayın. En güçlü anları çıkarırız, her biri ayrı bir reels olur.'],
  twGo: ['جرّب هذه الخاصية', 'Try this', 'Probar esta función', 'Essayer cette fonction', 'Das ausprobieren', 'Bunu dene'],

  ftTitle: ['كل اللي بيلزم الريل', 'Everything a reel needs', 'Todo lo que necesita un reel', 'Tout ce qu’il faut à un reel', 'Alles, was ein Reel braucht', 'Bir reelse gereken her şey'],
  ft1: ['فيديو لحد 5 ساعات', 'Videos of up to 5 hours', 'Vídeos de hasta 5 horas', 'Vidéos jusqu’à 5 heures', 'Videos bis 5 Stunden', '5 saate kadar video'],
  ft1b: ['بيقرأ الكلام من أوله لآخره.', 'It reads the speech from start to finish.', 'Lee todo lo que se dice, de principio a fin.', 'Il lit tout ce qui est dit, du début à la fin.', 'Es liest alles Gesagte von Anfang bis Ende.', 'Konuşmayı baştan sona okur.'],
  ft2: ['درجة من 100 لكل مقطع', 'A score out of 100 per clip', 'Una nota sobre 100 por clip', 'Une note sur 100 par extrait', 'Eine Note bis 100 pro Clip', 'Her klibe 100 üzerinden puan'],
  ft2b: ['ومعها السبب، حتى تختار أسرع.', 'With the reason, so you choose faster.', 'Con el motivo, para elegir antes.', 'Avec la raison, pour choisir plus vite.', 'Mit Begründung, damit du schneller wählst.', 'Gerekçesiyle, daha hızlı seçmen için.'],
  ft3: ['كلمات متزامنة', 'Captions in time', 'Subtítulos sincronizados', 'Sous-titres synchronisés', 'Untertitel im Takt', 'Eşzamanlı altyazı'],
  ft3b: ['الكلمة بتضوّي وقت ما تنحكى.', 'Each word lights up as it is said.', 'Cada palabra se ilumina al decirse.', 'Chaque mot s’allume quand il est dit.', 'Jedes Wort leuchtet, wenn es gesagt wird.', 'Her kelime söylenirken parlar.'],
  ft4: ['ترجمة لـ40 لغة', 'Translation into 40 languages', 'Traducción a 40 idiomas', 'Traduction en 40 langues', 'Übersetzung in 40 Sprachen', '40 dile çeviri'],
  ft4b: ['عربي وإنجليزي وغيرهم.', 'Arabic, English and more.', 'Árabe, inglés y más.', 'Arabe, anglais et d’autres.', 'Arabisch, Englisch und weitere.', 'Arapça, İngilizce ve daha fazlası.'],
  ft5: ['أربع مقاسات', 'Four sizes', 'Cuatro formatos', 'Quatre formats', 'Vier Formate', 'Dört boyut'],
  ft6: ['قص السكتات', 'Silences cut', 'Sin silencios', 'Silences coupés', 'Pausen raus', 'Sessizlikler kesilir'],
  ft6b: ['بيشيل الصمت من نص الكلام.', 'It takes the gaps out of the talk.', 'Quita los huecos de la charla.', 'Il retire les blancs du discours.', 'Es nimmt die Lücken aus dem Gespräch.', 'Konuşmadaki boşlukları çıkarır.'],
  ft7: ['إشارات وأيقونات', 'Signs and icons', 'Señales e iconos', 'Signes et icônes', 'Zeichen und Symbole', 'İşaretler ve simgeler'],
  ft7b: ['بالمونتاج، بتطلع مع الكلمة اللي بتنحكى.', 'In a montage, they come up with the word being said.', 'En el montaje, salen con la palabra dicha.', 'Au montage, ils arrivent avec le mot prononcé.', 'Im Schnitt erscheinen sie mit dem gesagten Wort.', 'Montajda, söylenen kelimeyle birlikte çıkar.'],
  ft8: ['ملف أو رابط', 'A file or a link', 'Archivo o enlace', 'Fichier ou lien', 'Datei oder Link', 'Dosya ya da link'],
  ft8b: ['من جهازك أو Google Drive أو Dropbox.', 'From your device, Google Drive or Dropbox.', 'De tu dispositivo, Google Drive o Dropbox.', 'Depuis votre appareil, Google Drive ou Dropbox.', 'Vom Gerät, von Google Drive oder Dropbox.', 'Cihazından, Google Drive’dan ya da Dropbox’tan.'],
  ft9: ['MP4 بدون علامة مائية', 'MP4 with no watermark', 'MP4 sin marca de agua', 'MP4 sans filigrane', 'MP4 ohne Wasserzeichen', 'Filigransız MP4'],
  ft9b: ['بتنزّله وبتنشره وين ما بدك.', 'Download it and post it anywhere.', 'Descárgalo y publícalo donde quieras.', 'Téléchargez-le et publiez-le où vous voulez.', 'Herunterladen und posten, wo du willst.', 'İndir, istediğin yerde paylaş.'],

  st1: ['ارفع الفيديو', 'Upload the video', 'Sube el vídeo', 'Importez la vidéo', 'Video hochladen', 'Videoyu yükle'],
  st1b: ['من جهازك، أو برابط Google Drive أو Dropbox.', 'From your device, or a Google Drive or Dropbox link.', 'Desde tu dispositivo o con un enlace de Google Drive o Dropbox.', 'Depuis votre appareil ou un lien Google Drive ou Dropbox.', 'Vom Gerät oder per Link von Google Drive oder Dropbox.', 'Cihazından ya da Google Drive veya Dropbox linkiyle.'],
  st2: ['اترك قصريل يحلله', 'Let Qasreel read it', 'Deja que Qasreel lo analice', 'Laissez Qasreel l’analyser', 'Qasreel analysieren lassen', 'Qasreel’e bırak'],
  st2b: ['سكّر الصفحة وارجع بعدين، الشغل بيكمّل لحاله.', 'Close the page and come back later. The work goes on.', 'Cierra la página y vuelve luego. El trabajo sigue.', 'Fermez la page et revenez plus tard. Le travail continue.', 'Schließ die Seite und komm später wieder. Es läuft weiter.', 'Sayfayı kapat, sonra dön. İş devam eder.'],
  st3: ['راجع واختر', 'Review and choose', 'Revisa y elige', 'Vérifiez et choisissez', 'Ansehen und auswählen', 'İncele ve seç'],
  st3b: ['شوف كل مقطع ودرجته، وصلّح الكتابة إذا بدك.', 'See each clip with its score, and fix the captions if you like.', 'Mira cada clip con su nota y corrige los subtítulos si quieres.', 'Voyez chaque extrait et sa note, corrigez les sous-titres si besoin.', 'Sieh jeden Clip mit Note und korrigiere die Untertitel, wenn du magst.', 'Her klibi puanıyla gör, istersen altyazıyı düzelt.'],
  st4: ['نزّل وانشر', 'Download and post', 'Descarga y publica', 'Téléchargez et publiez', 'Herunterladen und posten', 'İndir ve paylaş'],
  st4b: ['اختار المقاس ونزّل الفيديو.', 'Choose the size and download the video.', 'Elige el formato y descarga el vídeo.', 'Choisissez le format et téléchargez la vidéo.', 'Format wählen und Video herunterladen.', 'Boyutu seç ve videoyu indir.'],

  prNote: ['ابدأ مجانًا، ولا تحتاج إلى بطاقة ائتمانية للتجربة.', 'Start free. You don’t need a credit card to try it.', 'Empieza gratis. No necesitas tarjeta para probar.', 'Commencez gratuitement. Aucune carte bancaire pour essayer.', 'Starte kostenlos. Zum Testen brauchst du keine Kreditkarte.', 'Ücretsiz başla. Denemek için kredi kartı gerekmez.'],
  prAll: ['عرض جميع التفاصيل', 'Show all details', 'Ver todos los detalles', 'Voir tous les détails', 'Alle Details zeigen', 'Tüm ayrıntıları göster'],
  prPick: ['اختر الخطة', 'Choose this plan', 'Elegir este plan', 'Choisir cette offre', 'Plan wählen', 'Bu planı seç'],

  lpEnd: ['عندك حلقة طويلة؟ دع قصريل يجد أفضل لحظاتها.', 'Got a long episode? Let Qasreel find its best moments.', '¿Tienes un episodio largo? Deja que Qasreel encuentre lo mejor.', 'Un long épisode ? Laissez Qasreel trouver ses meilleurs moments.', 'Eine lange Folge? Lass Qasreel ihre besten Momente finden.', 'Uzun bir bölümün mü var? En iyi anlarını Qasreel bulsun.'],
  endGo: ['جرّب قصريل مجانًا', 'Try Qasreel free', 'Probar Qasreel gratis', 'Essayer Qasreel gratuitement', 'Qasreel gratis testen', 'Qasreel’i ücretsiz dene'],
  endHow: ['شاهد كيف يعمل', 'Watch how it works', 'Ver cómo funciona', 'Voir comment ça marche', 'Ansehen, wie es geht', 'Nasıl çalıştığını izle'],

  rfScore: ['الدرجة', 'Score', 'Nota', 'Note', 'Note', 'Puan'],
  rfLength: ['المدة', 'Length', 'Duración', 'Durée', 'Länge', 'Süre'],
  rfAll: ['الكل', 'All', 'Todos', 'Tous', 'Alle', 'Hepsi'],
  rfFrom: ['{n} وفوق', '{n} and up', '{n} o más', '{n} et plus', 'ab {n}', '{n} ve üzeri'],
  rfShort: ['لحد 30 ثانية', 'Up to 30 seconds', 'Hasta 30 segundos', 'Jusqu’à 30 secondes', 'Bis 30 Sekunden', '30 saniyeye kadar'],
  rfMid: ['من 30 لـ60 ثانية', '30 to 60 seconds', 'De 30 a 60 segundos', 'De 30 à 60 secondes', '30 bis 60 Sekunden', '30 ile 60 saniye arası'],
  rfLong: ['أكثر من دقيقة', 'Over a minute', 'Más de un minuto', 'Plus d’une minute', 'Über eine Minute', 'Bir dakikadan uzun'],
  rfNone: ['ما في مقاطع بهالاختيار.', 'No clips match this choice.', 'Ningún clip coincide.', 'Aucun extrait ne correspond.', 'Kein Clip passt dazu.', 'Bu seçime uyan klip yok.'],
};

export const LANDING_DICTIONARY = Object.fromEntries(LANGS.map((l, i) =>
  [l, Object.fromEntries(Object.entries(LANDING_TEXTS).map(([k, row]) => [k, row[i]]))])) as Record<Lang, Record<string, string>>;
