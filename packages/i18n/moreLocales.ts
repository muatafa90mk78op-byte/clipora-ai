/**
 * Texts that used to show in English in Spanish, French, German and Turkish. One line per text:
 * key | es | fr | de | tr. tests/locales.test.ts fails when a new text is left in English.
 */
const ROWS = `
stage_exporting|Exportar reels|Exporter les reels|Reels exportieren|Reelleri dışa aktar
quality4k|4K ultra alta definición|4K ultra haute définition|4K, höchste Auflösung|4K çok yüksek çözünürlük
framingLabel|Encuadre del video en el reel|Cadrage de la vidéo dans le reel|Bildausschnitt im Reel|Videonun reeldeki kadrajı
framingBlur|Video completo sobre fondo desenfocado|Vidéo entière sur fond flou|Ganzes Video vor unscharfem Hintergrund|Bulanık arka plan üzerinde videonun tamamı
framingFill|Llenar la pantalla y seguir a quien habla (lo mejor para reels)|Plein écran, en suivant la personne qui parle (idéal pour les reels)|Bild füllen und der sprechenden Person folgen (am besten für Reels)|Ekranı doldur, konuşanı takip et (reel için en iyisi)
framingFit|Imagen completa con franjas negras|Image entière avec bandes noires|Ganzes Bild mit schwarzen Balken|Siyah şeritlerle tam kare
hookTitleOn|Mostrar el gancho sobre el video|Afficher l’accroche sur la vidéo|Hook-Zeile über dem Video zeigen|Giriş cümlesini videonun üstünde göster
autoExportOn|Exportar todos los reels al terminar el análisis|Exporter tous les reels dès la fin de l’analyse|Nach der Analyse alle Reels automatisch exportieren|Analiz bitince bütün reelleri dışa aktar
reelPreparing|Preparando el reel…|Préparation du reel…|Reel wird vorbereitet…|Reel hazırlanıyor…
reelNotExported|Aún sin exportar|Pas encore exporté|Noch nicht exportiert|Henüz dışa aktarılmadı
hookLabel|Gancho|Accroche|Einstieg|Giriş
downloadReel|Descargar|Télécharger|Herunterladen|İndir
downloadAll|Descargar todo|Tout télécharger|Alle herunterladen|Tümünü indir
exportAll|Exportar todo|Tout exporter|Alle exportieren|Tümünü dışa aktar
reelsTitle|Reels listos|Reels prêts|Fertige Reels|Hazır reeller
reelsReady|listos|prêts|fertig|hazır
navMain|Menú|Navigation|Menü|Menü
navOwner|Propietario|Propriétaire|Inhaber|Site sahibi
navHome|Inicio|Accueil|Start|Ana sayfa
navProjects|Proyectos|Projets|Projekte|Projeler
navCampaigns|Campañas|Campagnes|Kampagne|Kampanya
navSettings|Ajustes|Options|Optionen|Ayarlar
navPlans|Planes|Offres|Tarife|Planlar
navReports|Avisos de usuarios|Signalements|Meldungen|Kullanıcı bildirimleri
planOwner|Cuenta del propietario|Compte propriétaire|Inhaberkonto|Site sahibi hesabı
planFree|Plan gratuito|Offre gratuite|Kostenloser Tarif|Ücretsiz plan
planOwnerSub|Acceso completo sin suscripción, además de códigos y avisos.|Accès complet sans abonnement, avec les codes et les signalements.|Voller Zugriff ohne Abo, dazu Codes und Meldungen.|Aboneliksiz tam erişim, ayrıca kodlar ve bildirimler.
viewPlans|Ver planes|Voir les offres|Tarife ansehen|Planları gör
goodMorning|Buenos días|Bonjour|Guten Morgen|Günaydın
goodAfternoon|Buenas tardes|Bon après-midi|Guten Tag|İyi günler
goodEvening|Buenas noches|Bonsoir|Guten Abend|İyi akşamlar
homeSub|Convierte videos largos en clips cortos y potentes. Empieza un proyecto o sigue lo que se está preparando.|Transformez vos longues vidéos en clips courts et percutants. Lancez un projet ou suivez ce qui se prépare.|Mach aus langen Videos starke kurze Clips. Starte ein Projekt oder sieh nach, was gerade entsteht.|Uzun videoları güçlü kısa kliplere dönüştür. Yeni bir proje başlat ya da hazırlananları takip et.
askAssistant|Preguntar al asistente|Demander à l’assistant|Assistenten fragen|Asistana sor
nowProcessing|En proceso|En cours de traitement|Wird gerade bearbeitet|Şu an işleniyor
someFailed|Un proyecto tuvo un problema.|Un projet a rencontré un problème.|Bei einem Projekt gab es ein Problem.|Bir projede sorun çıktı.
askWhy|Pregunta al asistente por qué|Demander pourquoi à l’assistant|Assistenten nach dem Grund fragen|Nedenini asistana sor
whyFailedPrompt|Mi proyecto "{title}" falló. ¿Cuál es la causa y cómo lo arreglo?|Mon projet « {title} » a échoué. Quelle est la cause et comment corriger ?|Mein Projekt „{title}“ ist fehlgeschlagen. Woran liegt es und wie behebe ich es?|"{title}" projem başarısız oldu. Nedeni ne, nasıl düzeltirim?
recentProjects|Proyectos recientes|Projets récents|Letzte Projekte|Son projeler
viewAll|Ver todo|Tout voir|Alle ansehen|Tümünü gör
assistantName|Asistente de IA|Assistant IA|KI-Assistent|Yapay zekâ asistanı
assistantTeaser|Pregunta lo que quieras sobre el sitio o envía una captura de un error: explica la causa y la solución, y avisa al desarrollador si hace falta.|Posez vos questions sur le site ou envoyez la capture d’une erreur : il explique la cause et la solution, et prévient le développeur si besoin.|Frag alles zur Seite oder schick einen Screenshot eines Fehlers: Er erklärt Ursache und Lösung und meldet sich bei Bedarf beim Entwickler.|Site hakkında her şeyi sor ya da hatanın ekran görüntüsünü gönder: nedenini ve çözümünü anlatır, gerekirse geliştiriciye haber verir.
tipsTitle|Consejos rápidos|Conseils rapides|Kurze Tipps|Kısa ipuçları
tip1|Los videos con voz clara dan los mejores clips.|Les vidéos où la voix est claire donnent les meilleurs clips.|Videos mit klarer Sprache ergeben die besten Clips.|Konuşmanın net olduğu videolar en iyi klipleri verir.
tip2|Si YouTube rechaza un enlace, descarga el video y sube el archivo.|Si YouTube refuse un lien, téléchargez la vidéo puis envoyez le fichier.|Wenn YouTube einen Link ablehnt, lade das Video herunter und dann als Datei hoch.|YouTube bir bağlantıyı reddederse videoyu indirip dosyayı yükle.
tip3|Elige 9:16 para TikTok, Reels y Shorts.|Choisissez 9:16 pour TikTok, Reels et Shorts.|Nimm 9:16 für TikTok, Reels und Shorts.|TikTok, Reels ve Shorts için 9:16 seç.
tip4|Puedes salir de la página: el proceso sigue solo.|Vous pouvez quitter la page : le traitement continue tout seul.|Du kannst die Seite verlassen, es läuft von allein weiter.|İşlem sürerken sayfadan çıkabilirsin, kendi kendine devam eder.
noMatches|Ningún proyecto coincide.|Aucun projet trouvé.|Keine passenden Projekte.|Eşleşen proje yok.
projectsSub|Todos tus proyectos en un lugar, con búsqueda y filtros.|Tous vos projets au même endroit, avec recherche et filtres.|Alle Projekte an einem Ort, mit Suche und Filtern.|Bütün projelerin tek yerde, arama ve filtrelerle.
filter_all|Todos|Tous|Alle|Tümü
filter_busy|En proceso|En cours|In Arbeit|İşleniyor
filter_completed|Terminados|Terminés|Fertig|Tamamlandı
filter_failed|Con error|En échec|Fehlgeschlagen|Başarısız
filter_draft|Borradores|Brouillons|Entwürfe|Taslak
assistantPlaceholder|Escribe tu pregunta… o pega una captura (Ctrl+V)|Écrivez votre question… ou collez une capture (Ctrl+V)|Schreib deine Frage… oder füge einen Screenshot ein (Strg+V)|Sorunu yaz… ya da ekran görüntüsü yapıştır (Ctrl+V)
send|Enviar|Envoyer|Senden|Gönder
err_INVALID_IMAGE|Ese archivo no es una imagen válida.|Ce fichier n’est pas une image valide.|Diese Datei ist kein gültiges Bild.|Bu dosya geçerli bir görsel değil.
screenshotOnly|(captura)|(capture d’écran)|(Bildschirmfoto)|(ekran görüntüsü)
reportSent|Aviso enviado al desarrollador|Signalement envoyé au développeur|Meldung an den Entwickler gesendet|Bildirim geliştiriciye gönderildi
assistantHello|¡Hola! Soy el asistente de Qasreel|Bonjour ! Je suis l’assistant de Qasreel|Hallo! Ich bin der Assistent von Qasreel|Merhaba! Ben Qasreel asistanıyım
assistantIntro|Pregúntame lo que quieras sobre el sitio o envía una captura de un error y te digo la causa y la solución.|Posez-moi vos questions sur le site ou envoyez la capture d’une erreur : je vous donne la cause et la solution.|Frag mich alles zur Seite oder schick einen Screenshot eines Fehlers. Ich nenne dir Ursache und Lösung.|Site hakkında istediğini sor ya da hatanın ekran görüntüsünü gönder; nedenini ve çözümünü söyleyeyim.
suggest1|¿Por qué se detuvo mi video?|Pourquoi ma vidéo s’est-elle arrêtée ?|Warum wurde mein Video gestoppt?|Videom neden durdu?
suggest2|¿Cómo hago clips con un enlace de YouTube?|Comment faire des clips à partir d’un lien YouTube ?|Wie mache ich Clips aus einem YouTube-Link?|YouTube bağlantısından nasıl klip yaparım?
suggest3|¿Cómo pongo subtítulos en inglés a un clip?|Comment ajouter des sous-titres anglais à un clip ?|Wie füge ich einem Clip englische Untertitel hinzu?|Bir klibe nasıl İngilizce altyazı eklerim?
suggestShot|Enviar la captura de un error|Envoyer la capture d’une erreur|Screenshot eines Fehlers senden|Hatanın ekran görüntüsünü gönder
screenshot|Captura de pantalla|Capture d’écran|Bildschirmfoto|Ekran görüntüsü
sendToDev|Enviar al desarrollador|Envoyer au développeur|An den Entwickler senden|Geliştiriciye gönder
assistantDown|El asistente está ocupado. Prueba en un minuto o envía el problema al desarrollador.|L’assistant est occupé. Réessayez dans une minute ou envoyez le problème au développeur.|Der Assistent ist gerade ausgelastet. Versuch es in einer Minute erneut oder melde das Problem dem Entwickler.|Asistan şu an yoğun. Bir dakika sonra dene ya da sorunu geliştiriciye gönder.
assistantOnline|En línea, responde en segundos|Répond en quelques secondes|Online, antwortet in Sekunden|Saniyeler içinde yanıtlar
newChat|Nuevo chat|Nouvelle discussion|Neuer Chat|Yeni sohbet
expand|Ampliar|Agrandir|Vergrößern|Genişlet
close|Cerrar|Fermer|Schließen|Kapat
attachShot|Adjuntar una captura|Joindre une capture d’écran|Screenshot anhängen|Ekran görüntüsü ekle
assistantHint|El asistente puede equivocarse. Nunca compartas contraseñas ni datos de tarjetas.|L’assistant peut se tromper. Ne partagez jamais de mot de passe ni de données de carte.|Der Assistent kann sich irren. Gib nie Passwörter oder Kartendaten weiter.|Asistan yanılabilir. Parola ya da kart bilgisi asla paylaşma.
assistantPageSub|Tu ayudante: responde preguntas, lee capturas y avisa de errores al desarrollador.|Votre aide personnelle : répond aux questions, lit les captures et signale les erreurs au développeur.|Dein Helfer: beantwortet Fragen, liest Screenshots und meldet Fehler dem Entwickler.|Kişisel yardımcın: soruları yanıtlar, ekran görüntülerini okur, hataları geliştiriciye bildirir.
signedInWithCode|Entraste con un código de acceso|Connecté avec un code d’accès|Mit Zugangscode angemeldet|Erişim koduyla giriş yapıldı
settingsSub|Tu cuenta, el aspecto del sitio y los ajustes de tus clips.|Votre compte, l’apparence du site et les réglages par défaut des clips.|Dein Konto, das Aussehen der Seite und die Standardwerte für Clips.|Hesabın, sitenin görünümü ve varsayılan klip ayarları.
accountTitle|Cuenta|Compte|Konto|Hesap
appearance|Apariencia|Apparence|Aussehen|Görünüm
themeLabel|Tema|Thème|Design|Tema
themeDark|Oscuro|Sombre|Dunkel|Koyu
themeLight|Claro|Clair|Hell|Açık
interfaceLanguage|Idioma del sitio|Langue du site|Sprache der Seite|Site dili
clipDefaults|Ajustes predeterminados de clips|Réglages par défaut des clips|Standardwerte für Clips|Varsayılan klip ayarları
clipDefaultsSub|Se aplican a cada proyecto nuevo. Puedes cambiarlos dentro de cada proyecto.|Appliqués à chaque nouveau projet. Vous pouvez les modifier dans chaque projet.|Gelten für jedes neue Projekt. Du kannst sie in jedem Projekt ändern.|Her yeni projeye uygulanır. Her projenin içinde değiştirebilirsin.
plansTitle|Planes y pagos|Offres et paiement|Tarife|Planlar ve ödeme
currentPlan|Tu plan actual|Votre offre actuelle|Dein aktueller Tarif|Şu anki planın
comingSoon|Próximamente|Bientôt|Demnächst|Yakında
planPro|Profesional|Professionnel|Profi|Profesyonel
planBusiness|Negocio|Entreprise|Geschäft|İşletme
pb4|Gestor de cuenta propio|Interlocuteur dédié|Eigene Ansprechperson|Özel hesap yöneticisi
reportsSub|Problemas que enviaron los usuarios desde el asistente, con capturas y un resumen.|Problèmes envoyés depuis l’assistant, avec captures et résumé.|Probleme, die über den Assistenten gemeldet wurden, mit Screenshots und Zusammenfassung.|Kullanıcıların asistandan gönderdiği sorunlar, ekran görüntüleri ve özetle.
reportOpen|Abierto|Ouvert|Offen|Açık
reportResolved|Resuelto|Résolu|Gelöst|Çözüldü
aiSummary|Resumen del asistente|Résumé de l’assistant|Zusammenfassung des Assistenten|Asistanın özeti
markResolved|Marcar como resuelto|Marquer comme résolu|Als gelöst markieren|Çözüldü olarak işaretle
reopen|Reabrir|Rouvrir|Wieder öffnen|Yeniden aç
noReports|Sin avisos. ¡Todo bien!|Aucun signalement. Tout va bien !|Keine Meldungen. Alles gut!|Bildirim yok. Her şey yolunda!
ovUsers|Usuarios|Utilisateurs|Nutzer|Kullanıcılar
ovCodes|Códigos activos|Codes actifs|Aktive Codes|Etkin kodlar
ovFailed|Fallos en 24 h|Échecs en 24 h|Fehler in 24 Std.|24 saatteki hatalar
ovReports|Avisos abiertos|Signalements ouverts|Offene Meldungen|Açık bildirimler
err_ASSISTANT_RATE_LIMITED|El asistente está ocupado. Prueba en un minuto.|L’assistant est occupé. Réessayez dans une minute.|Der Assistent ist gerade ausgelastet. Versuch es in einer Minute erneut.|Asistan şu an yoğun. Bir dakika sonra dene.
err_ASSISTANT_UNAVAILABLE|El asistente no está disponible. Prueba en un momento o envía el problema al desarrollador.|L’assistant est indisponible. Réessayez bientôt ou envoyez le problème au développeur.|Der Assistent ist gerade nicht erreichbar. Versuch es gleich noch einmal oder melde das Problem dem Entwickler.|Asistan şu an kullanılamıyor. Biraz sonra dene ya da sorunu geliştiriciye gönder.
adminPanel|Panel de control|Gestion|Admin|Kontrol paneli
signInSub|Escribe tu código de acceso o la contraseña del propietario.|Saisissez votre code d’accès ou le mot de passe du propriétaire.|Gib deinen Zugangscode oder das Inhaberpasswort ein.|Aldığın erişim kodunu ya da site sahibinin parolasını yaz.
codeOrPassword|Código de acceso o contraseña|Code d’accès ou mot de passe|Zugangscode oder Passwort|Erişim kodu ya da parola
noCodeYet|¿Sin código? Pídeselo al desarrollador del sitio.|Pas de code ? Demandez-le au développeur du site.|Noch kein Code? Frag den Entwickler der Seite.|Kodun yok mu? Sitenin geliştiricisinden iste.
newBadge|Nuevo|Nouveau|Neu|Yeni
heroPill|Subtítulos en árabe e inglés dentro del video|Sous-titres arabes et anglais incrustés dans la vidéo|Arabische und englische Untertitel im Video|Videonun içinde Arapça ve İngilizce altyazı
note1|Análisis del video completo|Analyse de toute la vidéo|Analyse des ganzen Videos|Videonun tamamı incelenir
note2|Sin marca de agua|Sans filigrane|Ohne Wasserzeichen|Filigransız
note3|Árabe completo, de derecha a izquierda|Arabe complet, de droite à gauche|Volles Arabisch, von rechts nach links|Sağdan sola tam Arapça
statLong|Duración máxima|Durée maximale|Maximale Videolänge|En uzun video
statLangs|Idiomas|Langues|Sprachen|Dil
statFormats|Formatos de exportación|Formats d’export|Exportformate|Dışa aktarma boyutu
statWhole|Del video analizado|De la vidéo analysée|Des Videos analysiert|Videonun incelenen kısmı
howKicker|Solo 3 pasos|Seulement 3 étapes|Nur 3 Schritte|Yalnızca 3 adım
howSub|De un video largo a clips listos para publicar en minutos.|D’une longue vidéo à des clips prêts à publier en quelques minutes.|Vom langen Video zu fertigen Clips in wenigen Minuten.|Uzun videodan dakikalar içinde paylaşıma hazır kliplere.
step1|Agrega tu video|Ajoutez votre vidéo|Video hinzufügen|Videonu ekle
step2|La IA lo analiza|L’IA l’analyse|Die KI analysiert es|Yapay zekâ inceler
step2b|Pasa la voz a texto, revisa el video entero y elige los momentos más fuertes, con el motivo de cada uno.|La parole devient texte, toute la vidéo est examinée et les moments les plus forts sont choisis, avec la raison de chaque choix.|Sprache wird zu Text, das ganze Video wird geprüft, und die stärksten Momente werden mit Begründung ausgewählt.|Konuşma metne çevrilir, videonun tamamı incelenir ve en güçlü anlar nedeniyle birlikte seçilir.
step3|Exporta y publica|Exportez et publiez|Exportieren und posten|Dışa aktar ve paylaş
step3b|Exporta un MP4 en el tamaño que necesites, con subtítulos, y publícalo enseguida.|Exportez un MP4 au format voulu, sous-titres compris, et publiez-le aussitôt.|Exportiere ein MP4 im passenden Format mit Untertiteln und poste es sofort.|İstediğin boyutta, altyazılı MP4 al ve hemen paylaş.
featuresKicker|Funciones|Fonctions|Funktionen|Özellikler
featuresTitle|Todo lo que necesitas para clips cortos y potentes|Tout ce qu’il faut pour des clips courts et percutants|Alles für starke kurze Clips|Güçlü kısa klipler için gereken her şey
featuresSub|Herramientas pensadas primero para el árabe, en seis idiomas.|Des outils pensés d’abord pour l’arabe, en six langues.|Werkzeuge, zuerst für Arabisch gedacht, in sechs Sprachen.|Önce Arapça için tasarlanan, altı dilde çalışan araçlar.
landingF6|Enlaces o archivos|Liens ou fichiers|Links oder Dateien|Bağlantı ya da dosya
landingF6b|YouTube, Instagram y Facebook, o sube directamente videos muy largos.|YouTube, Instagram et Facebook, ou l’envoi direct de très longues vidéos.|YouTube, Instagram und Facebook oder sehr lange Videos direkt hochladen.|YouTube, Instagram ve Facebook ya da çok uzun videoları doğrudan yükleme.
faqTitle|Preguntas frecuentes|Questions fréquentes|Häufige Fragen|Sık sorulan sorular
faq1|¿Cuánto puede durar mi video?|Quelle durée peut avoir ma vidéo ?|Wie lang darf mein Video sein?|Videom ne kadar uzun olabilir?
faq2|¿Los subtítulos quedan escritos en el video?|Les sous-titres sont-ils écrits sur la vidéo ?|Stehen die Untertitel im Video selbst?|Altyazılar videonun üzerine yazılıyor mu?
faq3|¿Cómo se eligen los mejores clips?|Comment les meilleurs clips sont-ils choisis ?|Wie werden die besten Clips ausgewählt?|En iyi klipler nasıl seçiliyor?
faq3a|La IA lee toda la transcripción, puntúa cada momento por gancho, idea completa, claridad y valor propio, y explica por qué.|L’IA lit toute la transcription et note chaque moment selon l’accroche, l’idée complète, la clarté et l’autonomie, puis explique pourquoi.|Die KI liest das ganze Transkript, bewertet jeden Moment nach Einstieg, Vollständigkeit, Klarheit und Eigenständigkeit und erklärt, warum.|Yapay zekâ metnin tamamını okur, her anı giriş gücü, bütünlük, netlik ve tek başına anlaşılırlık açısından puanlar ve nedenini açıklar.
hello|Hola|Bonjour|Hallo|Merhaba
dashSub|Crea un proyecto o sigue donde lo dejaste.|Créez un projet ou reprenez où vous en étiez.|Starte ein neues Projekt oder mach dort weiter, wo du warst.|Yeni bir proje oluştur ya da kaldığın yerden devam et.
kpiProjects|Proyectos|Projets|Projekte|Projeler
kpiClips|Clips encontrados|Clips trouvés|Gefundene Clips|Bulunan klipler
moreTitle|Nuevos reels del mismo video|Nouveaux reels de la même vidéo|Neue Reels aus demselben Video|Aynı videodan yeni reeller
moreSub|Busca momentos fuertes que no se usaron. Tus reels actuales no cambian.|Cherche des moments forts pas encore utilisés. Vos reels actuels ne changent pas.|Sucht starke Momente, die noch nicht genutzt wurden. Deine Reels bleiben, wie sie sind.|Daha önce kullanılmamış güçlü anları bulur. Eldeki reellerin olduğu gibi kalır.
moreBtn|Nuevos reels|Nouveaux reels|Neue Reels|Yeni reeller
moreCount|Cuántos reels|Combien de reels|Wie viele Reels|Kaç reel
noNewClips|Buscamos en el video y no hay más momentos fuertes que los ya hechos. Tus reels no cambiaron.|Nous n’avons trouvé aucun autre moment fort dans la vidéo. Vos reels n’ont pas changé.|Wir haben im Video keine weiteren starken Momente gefunden. Deine Reels sind unverändert.|Videoda, hazırlananların dışında yeni güçlü bir an bulamadık. Reellerin değişmedi.
allClipsTitle|Todos los clips encontrados|Tous les clips trouvés|Alle gefundenen Clips|Bulunan bütün klipler
kpiBusy|En proceso|En cours|In Arbeit|İşleniyor
kpiDone|Terminados|Terminés|Fertig|Tamamlandı
createSub|Ponle nombre y agrega el video en la página siguiente.|Donnez un nom au projet, puis ajoutez la vidéo à la page suivante.|Gib dem Projekt einen Namen, das Video kommt auf der nächsten Seite dazu.|Projeye ad ver, videoyu sonraki sayfada ekle.
stage_importing|Importar|Importation|Importieren|İçe aktarma
stage_transcribing|Transcribir|Transcription|Transkribieren|Yazıya dökme
stage_analyzing|Analizar y elegir|Analyse et choix|Analysieren und auswählen|İnceleme ve seçim
stage_completed|Listo|Prêt|Fertig|Hazır
draftHint|Agrega un video en «Fuente del video» y pulsa «Guardar y empezar».|Ajoutez une vidéo dans la partie source, puis appuyez sur « Enregistrer et démarrer ».|Füge oben ein Video hinzu und tippe auf „Speichern und starten“.|Yukarıdan bir video ekle, sonra “Kaydet ve başlat”a bas.
dropHint|MP4, MOV o WEBM, hasta 3 GB|MP4, MOV ou WEBM, jusqu’à 3 Go|MP4, MOV oder WEBM, bis 3 GB|MP4, MOV ya da WEBM, en fazla 3 GB
tabLink|Enlace|Lien|Per Link|Bağlantı
tabFile|Subir archivo|Envoyer un fichier|Datei hochladen|Dosya yükle
saveAndStart|Guardar y empezar|Enregistrer et démarrer|Speichern und starten|Kaydet ve başlat
saveAndRestart|Guardar y procesar de nuevo|Enregistrer et relancer|Speichern und neu starten|Kaydet ve yeniden işle
uploading|Subiendo… deja esta página abierta.|Envoi en cours… gardez cette page ouverte.|Wird hochgeladen… lass diese Seite offen.|Yükleniyor… bu sayfayı açık tut.
processingStarted|El proceso empezó ✓|Traitement lancé ✓|Bearbeitung gestartet ✓|İşlem başladı ✓
retry|Reintentar|Réessayer|Erneut versuchen|Tekrar dene
saved|Guardado|Enregistré|Gespeichert|Kaydedildi
seconds|s|s|Sek.|sn
reExport|Exportar de nuevo|Exporter à nouveau|Neu exportieren|Yeniden dışa aktar
showTranscript|Ver el texto del clip|Voir le texte du clip|Text des Clips anzeigen|Klibin metnini göster
clipsComing|Los clips aparecerán aquí al terminar el análisis…|Les clips apparaîtront ici à la fin de l’analyse…|Die Clips erscheinen hier, sobald die Analyse fertig ist…|Analiz bitince klipler burada görünecek…
adminSub|Controla quién puede usar el sitio y los ajustes de YouTube.|Gérez qui peut utiliser le site et les réglages YouTube.|Lege fest, wer die Seite nutzen darf, und verwalte YouTube.|Siteyi kimlerin kullanabileceğini ve YouTube ayarlarını yönet.
codesTitle|Códigos de acceso|Codes d’accès|Zugangscodes|Erişim kodları
codesSub|Crea un código para quien quieras, para siempre o por un tiempo, y desactívalo cuando quieras.|Créez un code pour qui vous voulez, à vie ou limité dans le temps, et désactivez-le à tout moment.|Erstelle Codes, unbegrenzt oder auf Zeit, und schalte sie jederzeit ab.|İstediğin kişi için süresiz ya da süreli kod oluştur, istediğin zaman kapat.
codeLabel|Nombre de la persona|Nom de la personne|Name der Person|Kişinin adı
codeDuration|Duración|Durée|Dauer|Süre
durLifetime|Para siempre|À vie|Unbegrenzt|Süresiz
dur7|7 días|7 jours|7 Tage|7 gün
dur30|30 días|30 jours|30 Tage|30 gün
dur90|3 meses|3 mois|3 Monate|3 ay
dur365|1 año|1 an|1 Jahr|1 yıl
createCode|Crear código|Créer un code|Code erstellen|Kod oluştur
thName|Nombre|Nom|Name|Ad
thCode|Código|Code|Code|Kod
thStatus|Estado|État|Status|Durum
thExpires|Vence|Expire|Läuft ab|Bitiş
thLastUsed|Último acceso|Dernière connexion|Letzte Anmeldung|Son giriş
thProjects|Proyectos|Projets|Projekte|Projeler
copy|Copiar|Copier|Kopieren|Kopyala
copied|Copiado|Copié|Kopiert|Kopyalandı
codeActive|Activo|Actif|Aktiv|Etkin
codeExpired|Vencido|Expiré|Abgelaufen|Süresi doldu
codeRevoked|Desactivado|Désactivé|Deaktiviert|Kapalı
enable|Activar|Activer|Aktivieren|Etkinleştir
disable|Desactivar|Désactiver|Deaktivieren|Kapat
confirmDisable|¿Desactivar este código? Su dueño saldrá de la cuenta enseguida.|Désactiver ce code ? Son titulaire sera déconnecté aussitôt.|Diesen Code deaktivieren? Die Person wird sofort abgemeldet.|Bu kod kapatılsın mı? Sahibinin oturumu hemen kapanır.
extend30|+30 días|+30 jours|+30 Tage|+30 gün
makeLifetime|Para siempre|À vie|Unbegrenzt|Süresiz
noCodes|Aún no hay códigos. Crea el primero arriba.|Pas encore de code. Créez le premier ci-dessus.|Noch keine Codes. Erstelle oben den ersten.|Henüz kod yok. İlkini yukarıdan oluştur.
codeFor|Código de acceso para|Code d’accès pour|Zugangscode für|Erişim kodu:
copyMessage|Copiar mensaje listo|Copier le message prêt|Fertige Nachricht kopieren|Hazır mesajı kopyala
inviteMessage|¡Hola! Este es el enlace de Qasreel y tu código de acceso:|Bonjour ! Voici le lien de Qasreel et votre code d’accès :|Hallo! Hier sind der Link zu Qasreel und dein Zugangscode:|Merhaba! Qasreel bağlantısı ve erişim kodun:
yourCode|Código|Votre code|Dein Code|Kod
err_TOO_MANY_ATTEMPTS|Demasiados intentos. Espera 15 minutos y prueba de nuevo.|Trop de tentatives. Attendez 15 minutes puis réessayez.|Zu viele Versuche. Warte 15 Minuten und versuch es erneut.|Çok fazla deneme. 15 dakika bekleyip tekrar dene.
err_INVALID_ACCESS_CODE|El código es incorrecto, venció o está desactivado.|Ce code est incorrect, expiré ou désactivé.|Dieser Code ist falsch, abgelaufen oder deaktiviert.|Bu kod yanlış, süresi dolmuş ya da kapatılmış.
err_WRONG_PASSWORD|Contraseña incorrecta.|Mot de passe incorrect.|Falsches Passwort.|Parola yanlış.
err_EXPIRY_IN_PAST|La fecha de vencimiento ya pasó.|La date d’expiration est déjà passée.|Das Ablaufdatum liegt in der Vergangenheit.|Bitiş tarihi geçmişte.
motto|Convierte videos largos en momentos potentes|Transformez vos longues vidéos en moments forts|Mach aus langen Videos starke Momente|Uzun videoları güçlü anlara dönüştür
landingF1|Análisis del video completo|Analyse de toute la vidéo|Analyse des ganzen Videos|Videonun tamamı incelenir
landingF1b|Pasa la voz a texto y revisa el video entero, no solo los primeros minutos.|La parole devient texte, puis toute la vidéo est examinée, pas seulement les premières minutes.|Sprache wird zu Text, dann wird das ganze Video geprüft, nicht nur die ersten Minuten.|Konuşma metne çevrilir, sonra yalnızca ilk dakikalar değil videonun tamamı incelenir.
landingF2|Puntuación explicada|Notes expliquées|Erklärte Bewertung|Açıklamalı puan
landingF2b|Cada clip recibe de 0 a 100 puntos con detalle: gancho, idea completa, claridad y valor propio.|Chaque clip reçoit une note de 0 à 100, détaillée : accroche, idée complète, clarté et autonomie.|Jeder Clip bekommt 0 bis 100 Punkte mit Aufschlüsselung: Einstieg, Vollständigkeit, Klarheit, Eigenständigkeit.|Her klip 0–100 arası puan alır: giriş gücü, bütünlük, netlik ve tek başına anlaşılırlık.
landingF3|Subtítulos en el video|Sous-titres incrustés|Untertitel im Video|Videonun üzerinde altyazı
landingF3b|Lo que se dice se escribe solo en el clip, en árabe, inglés y otros idiomas.|Les paroles s’écrivent automatiquement sur le clip, en arabe, en anglais et dans d’autres langues.|Das Gesagte wird automatisch in den Clip geschrieben, auf Arabisch, Englisch und in weiteren Sprachen.|Söylenenler klibe kendiliğinden yazılır: Arapça, İngilizce ve daha fazlası.
landingF4|Clips MP4 de verdad|De vrais clips MP4|Echte MP4-Clips|Gerçek MP4 klipler
landingF4b|Exporta en 9:16, 16:9, 1:1 y 4:5, listo para publicar.|Export en 9:16, 16:9, 1:1 et 4:5, prêt à publier.|Export in 9:16, 16:9, 1:1 und 4:5, bereit zum Posten.|9:16, 16:9, 1:1 ve 4:5 boyutlarında, paylaşıma hazır.
credit|Qasreel — Todos los derechos reservados|Qasreel — Tous droits réservés|Qasreel — Alle Rechte vorbehalten|Qasreel — Tüm hakları saklıdır
developerCredit|Diseño y desarrollo: Mustafa Mohammed Fares Abu Maamar|Conception et développement : Mustafa Mohammed Fares Abu Maamar|Design und Entwicklung: Mustafa Mohammed Fares Abu Maamar|Tasarım ve geliştirme: Mustafa Mohammed Fares Abu Maamar
captionsOn|Escribir subtítulos en el video|Incruster les sous-titres dans la vidéo|Untertitel ins Video schreiben|Altyazıyı videonun üzerine yaz
captionLanguage|Idioma de los subtítulos|Langue des sous-titres|Sprache der Untertitel|Altyazı dili
captionOriginal|El mismo que se habla|Identique à la langue parlée|Wie gesprochen|Konuşulan dille aynı
openApp|Abrir la aplicación|Ouvrir l’application|App öffnen|Uygulamayı aç
bd_hook|Gancho|Accroche|Einstieg|Giriş
bd_completeness|Idea completa|Idée complète|Vollständigkeit|Bütünlük
bd_clarity|Claridad|Clarté|Klarheit|Netlik
bd_standalone|Valor propio|Autonomie|Eigenständigkeit|Tek başına anlaşılırlık
themeToggle|Cambiar entre claro y oscuro|Passer du clair au sombre|Zwischen hell und dunkel wechseln|Açık ve koyu arasında geçiş
ytUpdated|Última actualización|Dernière mise à jour|Zuletzt aktualisiert|Son güncelleme
ytPaste|Pega aquí el contenido de cookies.txt|Collez ici le contenu de cookies.txt|Inhalt von cookies.txt hier einfügen|cookies.txt içeriğini buraya yapıştır
ytChooseFile|o elige un archivo cookies.txt|ou choisissez un fichier cookies.txt|oder eine cookies.txt-Datei wählen|ya da bir cookies.txt dosyası seç
ytSave|Guardar cookies|Enregistrer les cookies|Cookies speichern|Çerezleri kaydet
ytDelete|Borrar cookies|Supprimer les cookies|Cookies löschen|Çerezleri sil
ytSaved|Cookies guardadas|Cookies enregistrés|Cookies gespeichert|Çerezler kaydedildi
err_COOKIES_INVALID|No es un archivo de cookies de YouTube válido. Expórtalo desde youtube.com con la sesión iniciada.|Ce fichier de cookies YouTube n’est pas valide. Exportez-le depuis youtube.com en étant connecté.|Das ist keine gültige YouTube-Cookie-Datei. Exportiere sie angemeldet auf youtube.com.|Bu geçerli bir YouTube çerez dosyası değil. Oturum açıkken youtube.com’dan dışa aktar.
err_REMOTE_DOWNLOAD_FAILED|No se pudo descargar el video. Comprueba que el enlace sea público y correcto, o sube el archivo.|Impossible de télécharger la vidéo. Vérifiez que le lien est public et correct, ou envoyez le fichier.|Das Video konnte nicht geladen werden. Prüfe, ob der Link öffentlich und richtig ist, oder lade die Datei hoch.|Video bağlantıdan indirilemedi. Herkese açık ve doğru olduğunu kontrol et ya da dosyayı yükle.
err_INVALID_OR_CORRUPT_VIDEO|El archivo no es un video válido o está dañado.|Le fichier n’est pas une vidéo valide ou il est endommagé.|Die Datei ist kein gültiges Video oder beschädigt.|Dosya geçerli bir video değil ya da bozuk.
err_NO_AUDIO_TRACK|El video no tiene sonido.|La vidéo n’a pas de son.|Das Video hat keinen Ton.|Videoda ses yok.
err_SOURCE_TOO_LONG|El video supera el límite permitido (5 horas).|La vidéo dépasse la limite autorisée (5 heures).|Das Video ist länger als erlaubt (5 Stunden).|Video izin verilen sınırdan (5 saat) uzun.
err_TRANSCRIPTION_RATE_LIMITED|Se alcanzó el límite gratuito de transcripción. Espera un poco y empieza de nuevo.|La limite gratuite de transcription est atteinte. Patientez un peu, puis relancez.|Das kostenlose Limit für die Transkription ist erreicht. Warte etwas und starte dann neu.|Ücretsiz yazıya dökme sınırına ulaşıldı. Biraz bekleyip yeniden başlat.
err_NO_SPEECH_DETECTED|No se encontró voz en el video.|Aucune parole trouvée dans la vidéo.|Im Video wurde keine Sprache gefunden.|Videoda konuşma bulunamadı.
err_INTERNAL_ERROR|Hubo un error inesperado. Inténtalo de nuevo.|Une erreur inattendue est survenue. Réessayez.|Ein unerwarteter Fehler ist aufgetreten. Versuch es erneut.|Beklenmeyen bir hata oldu. Tekrar dene.
`;

const LOCALES = ['es', 'fr', 'de', 'tr'] as const;
export const MORE_DICTIONARY: Record<string, Record<string, string>> = { es: {}, fr: {}, de: {}, tr: {} };
for (const row of ROWS.trim().split('\n')) {
  const [key, ...texts] = row.split('|');
  if (texts.length !== LOCALES.length) throw new Error(`moreLocales: ${key} needs ${LOCALES.length} texts`);
  LOCALES.forEach((l, i) => { MORE_DICTIONARY[l][key] = texts[i]; });
}
