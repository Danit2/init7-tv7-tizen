# Init7 TV für Samsung Tizen (inoffiziell)

Inoffizielle App für **Init7 TV7** auf Samsung-Fernsehern mit Tizen. TV7 ist das IPTV-Angebot, das bei
Init7-Glasfaseranschlüssen dabei ist. Init7 bietet offizielle Apps nur für Google TV und Apple TV an; diese App bringt
TV7 direkt auf Samsung-TVs, mit Programmführer und ohne zusätzliches Gerät.

> **Nicht mit Init7 oder Samsung verbunden.** Die App funktioniert nur an einem Init7-Anschluss, weil Init7 den Zugriff
> über die IP-Adresse des Anschlusses freigibt (kein Login, kein DRM). Senderliste, Logos und Programmdaten werden zur
> Laufzeit von den öffentlichen Init7-Adressen geladen. Die App sammelt keine Daten.

## Funktionen

- **Alle 242 Sender** in der Reihenfolge von Init7 (`tvchannels.m3u`), SRF 1 ist Sender 1. Auch die 140 reinen
  Multicast-Sender laufen, über einen kleinen Relay-Dienst, der in der App selbst auf dem TV läuft.
- **Full HD (1080p, HEVC)** für SRF 1, SRF zwei, SRF info, RTS 1, RTS 2, RSI LA 1 und RSI LA 2 über die eigenen
  Full-HD-Multicast-Adressen von Init7. Gleicher Sender, gleiche Nummer; in den Einstellungen abschaltbar.
- **Info-Banner** mit Jetzt/Danach, Fortschritt, Badges für Auflösung (FHD/HD/SD) und Video-Codec (HEVC/H.264/MPEG-2)
  und aufklappbaren Sendungsdetails (Dauer, Kategorie, Staffel/Folge, Altersfreigabe, Mitwirkende, Beschreibung).
- **Senderliste** mit Logos, laufender Sendung und Filtern: Alle, ★ Favoriten, DE, FR, IT, EN, Welt.
- **TV-Guide** im Vollbild mit dem laufenden Bild als Bild-in-Bild, Filtern, „Jetzt“, „+1 Tag“, bis 3 Tage voraus.
- **Tonspuren** mit den Bezeichnungen des Senders (Audiodeskription, Klare Sprache, Dolby Digital 5.1). Ist die
  erste Tonspur eine Audiodeskription, startet die App auf der Haupttonspur.
- **Untertitel** (sofern der Stream welche hat und der TV sie liefert).
- **Empfang wählbar:** Multicast für alle Sender (Standard) oder HLS, wo Init7 es anbietet. Multicast kommt entweder
  vom eingebauten Relay oder von einem **externen udpxy**-Server im Heimnetz.
- Schnelles Zappen, Sendernummer per Ziffern, vorheriger Sender, letzter Sender beim Start, Stream-Info, automatische
  Neuversuche und Hinweise bei Problemen (z. B. „kein Multicast-Signal – IGMP prüfen“).

## Bedienung

Alles ist mit den Pfeiltasten, OK, BACK und CH erreichbar, Farbtasten sind nicht nötig (passt auch zur
SolarCell-Fernbedienung ohne Farb- und Zifferntasten).

| Taste | Live-TV | Senderliste | TV-Guide |
|---|---|---|---|
| ▲ ▼ · CH ∧∨ | Sender wechseln | Bewegen (CH = Seite) | Sender (▲ ganz oben = Filter · CH = Seite) |
| OK | Senderliste | Ansehen · **halten = Favorit** | Ansehen (wenn gerade läuft) |
| ◀ | TV-Guide | Vorheriger Filter | Frühere Sendung |
| ▶ | Optionen | Nächster Filter | Spätere Sendung |
| Ziffern (→ OK) | Sender per Nummer, `0` = vorheriger Sender | | |
| BACK | Banner ausblenden · 2× = Beenden | Schliessen | Zurück zu „Jetzt“ · nochmals = Schliessen |

Weitere Tasten, falls vorhanden: **INFO** = Sendungsdetails, **GUIDE** = TV-Guide, **CH-LIST** = Senderliste,
**PRE-CH** = vorheriger Sender, **Grün** = nächste Tonspur, **Rot/Gelb/⏯** = Favorit.

### Optionen (▶)

Ton ›, Untertitel ›, Favorit hinzufügen/entfernen, Vorheriger Sender, Sendungsdetails, TV-Guide, Stream neu laden,
Stream-Info › und ganz unten **Einstellungen ›**.

### Einstellungen

| Einstellung | Werte |
|---|---|
| Empfang | **Multicast (alle Sender)** · HLS, wo verfügbar |
| Full HD (SRF, RTS, RSI) | **Ein** · Aus |
| Multicast-Quelle | **Im TV (eingebaut)** · Externer udpxy (mit Adresse) |
| HLS-Player (Erweitert) | **Automatisch** · AVPlay HLS · AVPlay Segmente · HTML5 (hls.js) |
| Senderliste neu laden, Favoriten löschen | |

Darunter stehen Version, Zustand des Relay-Dienstes und die IP des Anschlusses.

## Installation

### 1. Entwicklermodus am TV einschalten (einmalig)

1. Am TV **Apps** öffnen.
2. **12345** eingeben (bei Fernbedienungen ohne Ziffern über die Taste **123** und das Zahlenfeld am Bildschirm).
3. **Developer Mode** auf **ON** stellen und die IP-Adresse des PCs eintragen.
4. TV neu starten (Ein/Aus-Taste ca. 5 Sekunden gedrückt halten).

### 2a. Bauen und installieren mit einem Befehl

Dafür braucht es [Node.js](https://nodejs.org) auf einem PC im selben Netz wie der TV:

```bash
git clone <URL dieses Repos>
cd <Repo-Ordner>
npm install
npm run deploy -- <IP-DES-TV>
```

Das Skript erstellt beim ersten Mal ein lokales Tizen-Signaturzertifikat, baut `dist/Init7TV.wgt`, installiert die
App auf dem TV und startet sie. Ohne IP-Adresse sucht es den TV im Netz `192.168.1.x` (anderes Netz:
`TV_SUBNET=192.168.0. npm run deploy`).

### 2b. Fertige `.wgt` aus den Releases

[`Init7TV.wgt`](../../releases/latest/download/Init7TV.wgt) aus den [Releases](../../releases/latest) laden und
mit `sdb` aus dem Tizen SDK installieren:

```bash
sdb connect <IP-DES-TV>:26101
sdb install Init7TV.wgt
```

Eine bereits installierte Version 1 wird ersetzt; Favoriten, letzter Sender und Empfangsart werden übernommen. Bricht
die Installation wegen einer anderen Signatur ab (die alte App wurde mit einem anderen Zertifikat gebaut), die alte App
zuerst am TV deinstallieren – dann gehen die alten Favoriten verloren.

## Wie es funktioniert

- **Wiedergabe:** Alles läuft im Hardware-Player des TV (`webapis.avplay`). Init7 sendet die Codecs so, wie die
  Sender sie ausstrahlen (MPEG-2/H.264/HEVC, MP2/AC-3), das können Browser-Player nicht abspielen.
- **Multicast:** Der TV-Webbrowser kann `udp://` nicht öffnen. Der Relay-Dienst der App (`tizen/service/relay-service.js`,
  ein Tizen-Webdienst auf `127.0.0.1:40223`) tritt der Multicast-Gruppe auf dem TV bei und liefert den MPEG-TS-Stream
  per HTTP an den Player. Er hält nur den laufenden Sender, tritt bei Funkstille neu bei und liest aus dem Stream die
  Spurbezeichnungen (`/info`) und Paketzähler (`/stats`).
- **Senderliste:** Die M3U von Init7 liefert alle 242 Sender in der richtigen Reihenfolge, die Channel-API ergänzt die
  HLS-Adressen und die beiden Full-HD-Listen (`srg-fhd-mc.m3u`, `srg-fhd-hls.m3u`) die Full-HD-Streams. Schlüssel ist
  überall die Multicast-Adresse. Die Liste wird gespeichert und alle 6 Stunden neu geladen; bis sie das erste Mal geladen
  ist, gilt die mitgelieferte Liste `tizen/data/lineup-fallback.json`.
- **Programmführer:** für alle Sender in 6-Stunden-Blöcken, nachgeladen dort, wo der Guide hinscrollt, und nach 3 Stunden
  aufgefrischt.
- **Empfang bleibt, was eingestellt ist:** Bei Fehlern versucht es die App mit wachsender Pause erneut (1, 2, 4 … 15 s),
  immer auf demselben Weg. Bleibt das Bild 12 s stehen, lädt sie den Stream neu. Hinweise zeigen, welche Einstellung
  helfen könnte; umgeschaltet wird nie von selbst.

## Fehlersuche

- **„Kein Multicast-Signal – IGMP prüfen“:** Der TV bekommt keine Multicast-Pakete. IGMP (bzw. IGMP-Proxy) im Router
  einschalten. Am zuverlässigsten ist ein Netzwerkkabel.
- **Multicast bleibt nach etwa 4–5 Minuten stehen:** Typisch für WLAN, wenn der TV die IGMP-Abfragen des Routers nicht
  empfängt und der Router den Stream deshalb abstellt. Der Relay tritt dann neu bei und die App lädt den Sender neu.
  Abhilfe: Netzwerkkabel, oder im Router die WLAN-Verschlüsselung testweise von „WPA2 + WPA3“ auf „WPA2“ stellen.
- **Senderwechsel zurück auf einen Sender, der vor wenigen Sekunden lief, dauert länger:** Das Netz liefert eine eben
  verlassene Multicast-Gruppe oft erst nach rund 10 Sekunden wieder. Der Relay hält den Sender deshalb nach dem Wegschalten
  noch 10 Sekunden, solange kein anderer läuft.
- **HLS-Sender bleiben hängen:** in den Einstellungen Empfang „Multicast“ wählen.

## Betrieb in einem getrennten Netz

Steht der Player in einem Netz ohne direkten Init7-Zugang (z. B. hinter einem Signage-Player im Technik-Netz),
kann ein Gerät am Init7-Anschluss die Brücke bilden – ohne die Netze zu verbinden:

- **Streams:** ein udpxy auf diesem Gerät holt den Multicast und liefert ihn per HTTP. In der App unter
  Einstellungen → Multicast-Quelle → **Externer udpxy** mit dessen Adresse.
- **Zugriffsprüfung:** Einstellungen → **Init7-Freigabe prüfen → Aus**, falls kein API-Proxy läuft.
- **Senderliste, Programmführer, Full HD, Logos:** der kleine Proxy aus `tools/init7-api-proxy/`
  (`docker compose up -d`). In der App unter Einstellungen → **API-Proxy** die Adresse `http://<gerät>:8088`
  eintragen. Läuft der Proxy, meldet sich die App von selbst als freigeschaltet, „Init7-Freigabe prüfen“ kann
  dann auf „Ein“ bleiben.

## Entwicklung

```bash
npm test          # Unit-Tests (Senderliste, EPG, Bezeichnungen, Relay mit Test-Stream), ohne TV
npm run serve     # Vorschau im Browser auf http://localhost:8080 (nur an einem Init7-Anschluss)
npm run build     # dist/Init7TV.wgt
npm run deploy    # bauen, auf den TV laden, starten
```

In der Browser-Vorschau laufen nur HLS-Sender mit H.264 (über hls.js); Multicast und der Relay-Dienst gibt es nur auf
dem TV. Tasten am PC: Pfeile, Enter, Esc/Backspace = BACK, Bild↑/↓ = CH, G = Guide, I = Info, L = Senderliste.

```
tizen/
  config.xml               App und Relay-Dienst (Init7TVApp.Init7TV, Init7TVApp.UdpxyService)
  index.html, css/app.css  Oberfläche (1920×1080)
  js/                      util, settings, api, channels, details, epg, relay, tracks, player,
                           banner, chlist, guide, menu, settings-view, main
  service/relay-service.js Multicast-Relay (ES5, läuft im Node.js des TV)
  data/lineup-fallback.json mitgelieferte Senderliste
  vendor/hls.min.js        hls.js für die Browser-Vorschau
scripts/                   bauen, signieren, installieren, Vorschau-Server
test/                      Node-Tests
tools/init7-api-proxy/     eigenständiger API-Proxy (nginx) für Betrieb in einem getrennten Netz
```

Der Code der App ist ES2015 ohne Build-Schritt (keine Destrukturierung, kein `async/await`, kein Flexbox-`gap`),
damit er auch auf älteren Tizen-Versionen läuft; der Relay-Dienst ist ES5.

## Herkunft und Lizenzen

Oberfläche, Bedienung und ein Teil der Logik (Senderliste aus M3U und Full-HD-Listen, Programmführer, PMT-Auswertung)
sind von [init7-tv-webos](https://github.com/ArdaDaMarda/init7-tv-webos) übernommen und für Tizen umgesetzt. Die
Lizenztexte der verwendeten Fremdteile stehen in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
