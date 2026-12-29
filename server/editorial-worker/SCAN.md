# Jarlhalla Publisher 0.3

Kjør `python3 scan.py /var/lib/jh-review` med NOTION_TOKEN fra hemmelighetslageret på en egen lesekonto. Bruk en privat katalog adskilt fra WordPress-køen. Ingen WordPress-tilgang kreves. Kjør skanningen før redaksjonell kontroll. Forrige arbeidsflyt i n8n er uendret.

Skanneren leser direkte undersider i redaksjonskalenderen, hopper over PUBLISHED og behandler DRAFT, Awaiting approval og Approved med formatet i IMPORT.md. Den deler Jarlhalla Live News etter H2 (domene · QUEUED eller PUBLISHED) og H3 (sak). Bare hoveddomenet, games og research støttes. Saker flyttes aldri mellom domener. Ukjente sider telles separat. Sider med ugyldig format eller lesefeil registreres i issues. Fritekst på selve kalendersiden inngår ikke.

- review.json er privat. Innholdet er ukontrollert redaksjonelt materiale. Bruk kun som grunnlag for gjennomgang. Ingen sak sendes automatisk til WordPress.
- scan-status.json inneholder bare tidspunkt, tilstand og antall for en fremtidig Gateway-leser. ok betyr fullført skanning av støttede sider. partial, empty og failed gir feilkode. Ved failed kan forrige review.json ligge igjen. Sjekk tidspunktet før bruk. Ingen Gateway-rute er aktivert.
- possible_duplicate markerer samsvar i tittel eller delt kildelenke i én skanning. source_review betyr færre enn to ulike HTTPS-lenker. editor_review krever fortsatt faktasjekk. published_label viser kun Notions merking. Ingen av disse resultatene dokumenterer offentlig publisering.

Validering 19.12.2026 med konverterte Notion-utdrag fra 17.–19. desember: 18 saker, 1 merket publisert, 14 til kildekontroll og 3 til redaksjonell gjennomgang. Utdragene er ikke inkludert. Direkte REST-kjøring med tjenestekonto gjenstår. Se README.md og IMPORT.md for tidligere moduler.


## Kompatibilitet med nyhetskøer i flere runder

Skanneren godtar også den observerte overskriftsformen
`domene · QUEUED — Second round` (First–Tenth round, også for PUBLISHED).
Runden endrer ikke mål eller status; ukjente domener, statuser og suffix
avvises fortsatt. Ingen sak sendes til WordPress eller flyttes mellom domener.

Avsnitt som begynner med `Editorial verification:` oppbevares separat i
sakens private `review_notes`; `Status DD.MM.YYYY:` og
`Read-only operations check:` lagres i rapportens private `page_notes`
med side-ID. Lenker i disse notatene bidrar ikke til artikkelens
kildetelling/deduplisering. Uventet fritekst etter notatgrensen gir feil
i stedet for å bli del av artikkelen. En PUBLISHED-etikett er fortsatt
kun kildens merking, ikke offentlig verifikasjon eller godkjenning.

Regresjonsdekning: syntetisk 16-sakers kø med fem runder (10 hoveddomene,
6 Games), en 1-sakers kø med redaksjons-/driftsnotater, ukjente mål/status/runder,
og publisert etikett. Fixture-strukturen er basert på Notion-køene datert
23.–24.12.2026; ingen reelle artikkeltekster, hemmeligheter eller
autoriserte nettverkskall er del av testene.

## Kompatibilitet 28.12.2026

Skanneren støtter de observerte emneetikettene `Construction` og
`AI and infrastructure` bare på hoveddomenet. De endrer verken mål,
status eller godkjenning. Andre emneetiketter avvises.

Den observerte datolinjen og kø-/volumstatusen ved starten av siden
lagres som private `page_notes`, ikke som artikkeltekst. De to observerte
Games-seksjonsoppsummeringene behandles som sidenotater bare etter en
redaksjonell verifikasjon i en Games-sak; andre avsnitt forblir under
den strenge, feil-lukkede grensen. Lenker i metadata teller aldri som
artikkelkilder eller dedupliseringsnøkler.

Validering: 35 lokale unittest-tester PASS. Den nye syntetiske 13-sakers
fixture gir 10 Games og 3 Main, alle QUEUED. En separat, midlertidig
konvertering av den lesbare Notion-siden 28.12 ga 13 saker (Games 10,
Main 3, Research 0), 12 source_review, 1 editor_review, 4 sidenotater
og 13 redaksjonsnotater. Dette er ikke en direkte Notion REST-kjøring,
kildeverifisering eller offentlig publiseringskvittering.

## Ukeskontroll 22.–28.12.2026

Den observerte overskriften `games.jarlhalla.com · PUBLISHED ON MAIN SITE ·
PORTAL PENDING` registreres med egen status `PORTAL_PENDING` og
`portal_pending_review`. Dette er en kildeetikett for eksisterende
hovedsidepublisering og ventende Games-visning, ikke bevis for publisering
på Games og ikke en bestilling om å publisere der. Den deltar i
duplikatkontrollen før QUEUED-saker. Andre domener eller suffikser med
denne blandede statusen avvises.

Lenket overskrift for PUBLISHED/PORTAL_PENDING kan registreres som privat
`publication_url_label` bare ved nøyaktig HTTPS-portalvert og en artikkelsti.
Den observerte publiseringskvitteringen før brødtekst lagres som
`publication_notes`, ikke som kilde eller brødtekst. Kvittering med feil
status, mål eller plassering avvises. Disse feltene er uverifiserte
opplysninger fra Notion.

`Round status:` og de observerte Games-rundeoppsummeringene lagres som
sidenotater bare på korrekt redaksjonell grense. Dagsstatus kan inneholde
den observerte Games-kapsetningen bare når Games er 10/10. Ukjent
fritekst etter verifikasjon avvises fortsatt.

Validering i separat lokal konvertering av lesbar Notion Markdown
(22.–28. desember, ikke direkte REST): 7 av 7 sider, 82 saker,
0 parserissues, 75 QUEUED (Main 19, Games 56), 6 PUBLISHED-etiketter,
1 PORTAL_PENDING. 58 source_review, 17 editor_review, 6 published_label,
1 portal_pending_review; 0 exact-match possible_duplicate.
39 sidenotater, 55 redaksjonsnotater og 7 publiseringskvitteringer separat.
Før oppdateringen avviste skanneren 5 av 7 sider. Seks nye syntetiske
testmetoder; 41 lokale tester bestått. Ingen reell artikkeltekst lagt inn
i testfixtures eller repo. Dette verifiserer ikke status på offentlig
nettsted, kildeinnhold, bilder, godkjenning eller live REST-integrasjon.
