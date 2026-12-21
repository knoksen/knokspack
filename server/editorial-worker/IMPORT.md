# Tillegg 0.2 – fra Notion til redaksjonell kontroll

Bruk prepare.py sammen med publish.py på en separat redaktørkonto. Grunnoppsettet i README.md gjelder fortsatt. Importen er et eget kommandolinjesteg før n8n. Den bruker samme miljøvariabler og mål som arbeideren. Sett disse via hemmelighetslager. Test i en separat stagingkopi først.

Lag en privat, varig mappe for kontroll og kvitteringer, utenfor queue. Bruk samme mappe for alle saker på ett nettsted og én operatør om gangen. Eksempel i Bash med side-ID fra redaksjonskalenderen.

```bash
mkdir -p -m 700 review
PAGE=438fe29092ad8163b322c58ac3daae06
python3 prepare.py "$PAGE" review
```

Dette leser en direkte underside og viser kontrollsummen. Se gjennom review/$PAGE.preview. Status, Slug og Meta description må stå på egne linjer før én H1. Bruk H2 Sources med minst to eksterne HTTPS-lenker og avslutt med H2 Editorial approval summary. Tekst etter denne grensen holdes utenfor. Flate avsnitt, sitater, lister og H2/H3 støttes. Sjekk formatering og eventuelle redaksjonsnotater manuelt. Nyhetskøer med flere artikler støttes ikke. Ingen Notion-status gir tillatelse til publisering.

Neste kommando skriver til WordPress med upload_files. Medier kan bli offentlig tilgjengelige straks. Bruk bare godkjente, rettighetsavklarte JPEG-filer uten private metadata. Kontroller filen separat. Verktøyet sjekker bare størrelse og JPEG-signatur. Angi kontrollsummen og faktisk alternativ tekst i variablene før kjøring.

```bash
python3 prepare.py "$PAGE" review --upload-reviewed "$DIGEST" --jpeg cover.jpg --alt "$ALT"
```

Kvitteringen hindrer ny opplasting av samme fil i samme mappe. Ved avbrudd må operatøren avstemme kvittering mot mediebiblioteket før nytt forsøk. Kontroller JSON-filen og flytt bare den ferdige artikkelfilen til queue. Fortsett i check som beskrevet i README. Ingen automatisk overføring av godkjenning. Ved tilbakeføring behold kvitteringer og vurder ubrukte medier manuelt.
