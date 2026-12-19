# Jarlhalla Publisher 0.1

Separat Linux-arbeider for jarlhalla.com. Python 3.11+, ingen eksterne pakker. Ingen åpne porter. Kjør først `python3 -m unittest -v` i denne mappen. Testene bruker simulerte tjenester. Ingen installasjon skjer ved import.

## Grensesnitt

- Redaktør eller eksisterende eksportjobb legger én UTF-8 JSON per sak i queue. Notion-kalenderen er fritekst og brukes som publiseringslogg. Modulen henter ikke automatisk utkast fra fritekst.
- Gateway kan lese status.json via en avgrenset lesetilgang. Filen viser tid i UTC, modus, antall filer og om siste kjøring lyktes. Tom kø gir feil. Vis gammel status som ukjent. Ingen Gateway-rute er endret.
- n8n.json har manuell start, SSH og kontroll av returkode. Importer inaktivt og velg en egen SSH-identitet med tvungen kommando /usr/local/bin/jh-publish og deaktivert videresending. Ingen generell shelltilgang. Kontroller SSH-nodens returformat mot installert versjon før planlegging. Bruk eksisterende redaksjonell tidsplan når staging er godkjent.
- WordPress mottar tittel, innhold, slug, utdrag og eksisterende medie-ID. Ingen opplasting, bildegenerering eller spesialfelter for SEO-plugins. Kildeformat og lenketekst kontrolleres maskinelt. Redaktør verifiserer faginnhold, faktiske lenker, bilderettigheter og tilganger.

## Oppsett etter godkjent utrulling

1. Bruk separat tjenestekonto uten administratorrolle. Installer publish.py i /opt/jh-publisher og jh-publish i /usr/local/bin, begge eid av root uten skriverett for tjenesten. Under /var/lib/jh-publisher trenger tjenesten skrivetilgang til status og lås samt state/. Beskytt queue/ og approvals/ mot endring fra arbeideren med separat redaktøreier og beskytt også katalogoppføringene (f.eks. root-eid overmappe med sticky bit). Én vert og ett varig tilstandslager. Ta sikkerhetskopi av state.
2. Opprett /etc/jh-publisher.env som root, 0640 med egen tjenestegruppe. Bruk shell-siterte verdier fra hemmelighetslager for WP_USER, WP_APP_PASSWORD, WP_AUTHOR_ID (numerisk bruker-ID), NOTION_TOKEN og JH_MODE=check. Filen leses som shellkode og må kun endres av root. Del kun redaksjonssiden med Notion-integrasjonen (lese og legge til blokker). Start med WordPress-rett til egne utkast og lesing av media. Bekreft at wp-json er tilgjengelig og at kontoen ser relevante innlegg. Duplikatkontroll er begrenset til synlige innlegg og eksakt slug eller tittel fra søket. Kontroller også andres private utkast manuelt.
3. Staging krever separat kopi med SITE og CALENDAR endret til testmål og egne testkontoer. Standardmål er produksjon. Verifiser gjenoppretting, feltkonvertering i WordPress, offentlig mal, lenker, synlighet og n8n før overgang.

## Arbeidsflyt

Eksempel på queue/prove.json med plassholdere. Erstatt alle eksempeldata før bruk.

```json
{"slug":"prove","title":"Prøve","excerpt":"Kort sammendrag","featured_media":123,"content":"<p><a href=\"https://jarlhalla.com/\">Hjem</a> <a href=\"https://example.org/a\">A</a> <a href=\"https://example.org/b\">B</a></p>","sources":["https://example.org/a","https://example.org/b"]}
```

1. Kjør jh-publish i check. Dette leser eksterne data og viser kontrollsummen. Kontroller originalen. En betrodd operatør oppretter approvals/prove.json med den faktiske referansen til godkjenningen og kontrollsummen.

```json
{"mode":"draft","digest":"ERSTATT","actor":"redaktor","reference":"SAK-123"}
```

2. Sett JH_MODE=draft og kjør igjen. Kontroller mottatt WordPress-ID, forhåndsvisning og medie-ID. Ved endringer stopper arbeideren. Avstem tilstand manuelt.
3. Først etter uavhengig bekreftet publiseringsvedtak for denne versjonen setter operatøren mode til live i godkjenningsfilen og legger til id som heltall med riktig WordPress-ID. Bruk vedtakets referanse. Sett JH_MODE=live og ALLOW_PUBLICATION=yes i tjenestemiljøet med publiseringsrett for egne innlegg. Modus gjelder hele køen. Flytt ferdige saker ut av køen, behold state. Godkjenningen bygger på filrettigheter og operatørkontroll, ingen digital signatur.
4. Ved feil etter publisering kan samme jobb kjøres igjen med uendret godkjenning. Den leser status og kontrollerer offentlig URL, ID og tittel før Notion-logg. Ved tvetydig skrivefeil kontroller WordPress manuelt mot state. Ikke slett tilstanden for å prøve igjen. Samtidige eksterne endringer mellom kontroll og publisering er ikke låst.
5. Stans ved å deaktivere arbeidsflyten, fjerne ALLOW_PUBLICATION og gå tilbake til check. Trekk tilbake app-passord ved avvik. Eventuell avpublisering utføres manuelt på bekreftet ID i WordPress etter beslutning. Legg til korrigerende logg i Notion. Ingen automatisk sletting.
