# Änderungen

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
