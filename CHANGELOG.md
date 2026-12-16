# Änderungen

## 2.5.0

- Neue Multicast-Quelle **„Direkt (UDP)"** neben „Im TV (eingebaut)" und „Externer udpxy". Das Gerät spielt
  die `udp://`-Multicast-Adresse direkt ab, ganz ohne Relay – für ein Gerät, das direkt am Init7-Netz hängt
  und UDP selbst empfangen kann (z. B. ein SSSP-Signage-Player). Normale Consumer-TVs können das nicht.
- Kommt bei „Direkt" nach ein paar Sekunden kein Bild, zeigt die App denselben Multicast-/IGMP-Hinweis wie
  beim Relay (meist: Gerät nicht am Init7-Netz oder IGMP leitet die Gruppe nicht weiter).

## 2.4.0

- Neue Einstellung **„Wiedergabepuffer"** (Erweitert, 1–5 s, Standard 2 s). Ein größerer Puffer glättet kleine
  Ton-/Bild-Stocker, wenn der Stream über einen Relay bzw. externen udpxy kommt (dessen TCP-Schübe der Player
  sonst mit nur 1 s Reserve abfangen musste) – dafür wird der Senderwechsel etwas träger.
- Der Puffer galt bisher fest mit 1 s für Multicast/udpxy; er ist jetzt einstellbar und wird auf den laufenden
  Sender sofort angewandt.

## 2.3.0

- Untertitel sind jetzt zuverlässig von Haus aus **aus** – auch bei den SRG-Full-HD-Sendern, die kurz nach dem
  Umschalten von selbst einen DVB-Untertitel einblenden. Dieser wird jetzt aktiv unterdrückt und beim
  Sender-/Segmentwechsel erneut zurückgesetzt.
- Im ▶-Menü gibt es immer einen **Untertitel**-Eintrag, solange ein Sender läuft: eine Auswahl (Aus + Sprachen),
  wenn der Stream wählbare Untertitelspuren meldet, sonst einen einfachen Schalter **„Untertitel: Aus/Ein“**
  (für die Full-HD-Sender, bei denen keine wählbare Spur gemeldet wird).

## 2.2.0

- Neue Einstellung **„API-Proxy“** (Erweitert). Zeigt ein Player auf ein Gerät, das am Init7-Anschluss hängt
  (z. B. ein TrueNAS mit zwei Netzwerkkarten), laufen Senderliste, Programmführer, Full-HD-Liste und Senderlogos
  auch in einem getrennten Netz. Leer = direkter Zugriff wie bisher.
- Ist der API-Proxy gesetzt, läuft auch die Zugriffsprüfung darüber (also über den Init7-Anschluss), die App
  meldet sich dann von selbst als freigeschaltet.
- Fertiger, eigenständiger Proxy-Container unter `tools/init7-api-proxy/` (nginx, `docker compose up -d`).

## 2.1.0

- Neue Einstellung **„Init7-Freigabe prüfen“** (Erweitert). Auf „Aus“ überspringt die App die Zugriffsprüfung und
  spielt trotzdem. Gedacht für einen Player in einem getrennten Netz, der die Sender über einen Relay/udpxy bekommt,
  der an einem Init7-Anschluss hängt (z. B. ein TrueNAS mit zwei Netzwerkkarten).
- Die Meldung „nicht freigeschaltet“ erklärt diesen Fall und lässt sich mit ▶ direkt auf die Einstellungen öffnen,
  sodass die Prüfung auch von diesem Bildschirm aus abgeschaltet werden kann.
- udpxy-Statusabfrage korrigiert (ohne abschliessenden Schrägstrich), damit „erreichbar“ in den Einstellungen stimmt.

## 2.0.0

- Neue Oberfläche nach dem Vorbild von init7-tv-webos: Info-Banner, Senderliste links, TV-Guide mit Bild-in-Bild,
  Optionsmenü (▶) und eigene Seite **Einstellungen**. Alles auf Deutsch.
- Bedienung: OK = Senderliste, ◀ = TV-Guide, ▶ = Optionen, ▲▼/CH = Sender wechseln, `0` = vorheriger Sender,
  OK halten in der Senderliste = Favorit. Schnelles Zappen.
- Senderliste in der Reihenfolge von Init7: wird live aus `tvchannels.m3u` geladen, SRF 1 ist Sender 1 (vorher stand
  TV4E an erster Stelle). Die mitgelieferte Ersatzliste ist ebenfalls korrigiert.
- Full HD (1080p HEVC) für SRF 1, SRF zwei, SRF info, RTS 1, RTS 2, RSI LA 1 und RSI LA 2 über die Full-HD-Adressen von
  Init7, abschaltbar.
- Alle 242 Sender in beiden Empfangsarten; „HLS, wo verfügbar“ spielt die übrigen 140 über Multicast.
- Programmführer für alle Sender in 6-Stunden-Blöcken statt einzeln pro Sender; Sendungsdetails mit Kategorie,
  Staffel/Folge, Altersfreigabe und Mitwirkenden.
- Tonspuren mit den Bezeichnungen des Senders (Audiodeskription, Klare Sprache, Dolby Digital 5.1), Start auf der
  Haupttonspur, wenn die erste Spur eine Audiodeskription ist. Untertitel-Auswahl.
- Relay-Dienst: ein Beitritt pro Sender, geteilt von allen Verbindungen; erneuter Beitritt bei Funkstille; Spurinfo
  (`/info`) und Zähler (`/stats`) für den Hinweis „kein Multicast-Signal“.
- Neuversuche mit wachsender Pause und Hänger-Erkennung, immer auf dem eingestellten Empfangsweg; Zugriffsprüfung des
  Init7-Anschlusses.
- Externer udpxy mit frei wählbarer Adresse und Auswahl des HLS-Players bleiben, jetzt in den Einstellungen.
- Favoriten, letzter Sender und Empfangsart aus Version 1 werden übernommen. Die vorbelegten Favoriten und die
  Favoriten-Leiste im Banner entfallen.
- Neues App-Icon.
- Unit-Tests (`npm test`), auch im GitHub-Workflow.
