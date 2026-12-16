# Init7 API-Proxy

Kleiner Reverse-Proxy für die Init7-TV-App, wenn der Player in einem Netz steht, das Init7 **nicht direkt**
erreicht (z. B. ein getrenntes Technik-Netz). Der Proxy läuft auf einem Gerät, das **am Init7-Anschluss hängt**
(z. B. ein TrueNAS mit zwei Netzwerkkarten), und reicht nur die nötigen Init7-Daten weiter:

- Senderliste (`tvchannels.m3u`)
- Programmführer (EPG)
- Full-HD-Liste (SRF/RTS/RSI)
- Senderlogos

Die Live-Streams laufen davon getrennt über udpxy – der Proxy ist nur für diese HTTP-Daten.

## Installation

Beide Dateien (`docker-compose.yaml`, `nginx.conf`) in einen Ordner legen, dann:

```bash
docker compose up -d
```

Test im Browser: `http://<dieses-geraet>:8088/` muss `init7 api proxy ok` zeigen.
Und `http://<dieses-geraet>:8088/proxy/api.init7.net/tvchannels.m3u` muss die Senderliste zeigen.

## In der App eintragen

Einstellungen → **API-Proxy** → `http://<dieses-geraet>:8088`

Dann laufen Senderliste, Programmführer, Full HD und Logos auch im getrennten Netz. Weil die Zugriffsprüfung
dann ebenfalls über den Proxy (und damit über den Init7-Anschluss) läuft, meldet die App sich von selbst als
freigeschaltet – „Init7-Freigabe prüfen“ kann auf „Ein“ bleiben.

## Hinweise

- `network_mode: host` sorgt dafür, dass der Proxy genauso ins Internet geht wie das Gerät selbst (so wie dein
  `curl`-Test) und auf Port 8088 auch auf der Technik-Netzwerkkarte erreichbar ist.
- Port ändern: in `nginx.conf` die Zeile `listen 8088;` anpassen.
- Es werden ausschliesslich die drei Init7-Hosts weitergeleitet, nichts anderes.
