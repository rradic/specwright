# Specwright — implementacioni brief

Desktop IDE za spec-driven razvoj, povezan sa Claude Code-om ili drugim agentom. Ovaj dokument sažima sve odluke iz razgovora i dizajna, da se može krenuti u implementaciju.

- Dizajn (10 ekrana, klikabilan prototip): https://claude.ai/artifact/WXm6RJajpkngfZuDbGWJtU
- Radni naziv „Specwright" je privremen.

---

## 1. Cilj

Jedno mesto za ceo tok od ideje do merge-a:

1. **Grill** (`/grill-with-docs`): Q&A u rundama; usput nastaju ADR-ovi i glossary.
2. **Spec** (`/to-spec`): od razgovora nastaje spec.
3. **Tiketi** (`/to-tickets`): spec se seče na vertikalne slice-ove; korisnik potvrđuje listu i zavisnosti; objavljuju se.
4. **Sandcastle** (`pnpm sandcastle --spec N`): gradi tikete u rundama, u pozadini.
5. **PR**: draft PR lane → master (Summary, lista tiketa, „Needs your decision", `Closes #spec`). Merge radi čovek.

IDE ne zamenjuje agenta. On je kontrolna tabla, editor i chat oko agenta.

---

## 2. Domenski model

### Projekat (novo, glavni kontekst)
- Projekat = folder/repo na disku. **Sve je vezano za projekat**: specovi, tiketi, graf, znanje, kanban, sandcastle, sesije.
- **Izvor specova i tiketa bira se po projektu**, ne po specu: `local` ili `github`.
- Konfiguracija: `.specwright/project.yaml` u repou (nastaje kroz onboarding, sekcija 5).

```yaml
source: local            # local | github
github:                  # samo ako je source: github
  repo: owner/name
paths:
  specs: specs/
  tickets: specs/*/tickets/
  adr: docs/adr/
  glossary: GLOSSARY.md
agents:
  build: claude-code     # agent koji gradi tikete
  review: codex-cli      # opcionalno, drugo mišljenje u review-u
sandcastle:
  max_parallel: 4
  lane: lane/spec-{n}
  merge: manual          # ko merge-uje lane u master
triage:
  ready_by: human        # ko daje ready-for-agent
```

### Spec
- Jedan feature. GitHub: issue `Spec: <feature>`, label `spec`, vlasnik = assignee. Lokalno: `specs/NNN-slug/spec.md` sa frontmatter-om.
- Telo: Problem → Solution → User Stories (numerisana lista) → Implementation Decisions → Testing Decisions → Out of Scope → Notes.
- Ima N tiketa (sub-issue / podfolder). Može biti `blocked by` drugi spec.
- Zatvara se kad su svi tiketi zatvoreni i lane PR merge-ovan.

### Tiket
- Vertikalni slice (schema → API → UI → test). Naslov `<feature> NN: <slice>`, label `ticket` + triage label.
- Telo: `## Parent`, `## What to build`, `## Acceptance criteria` (checkbox), `## Touches` (ključevi `server:x`, `web:x`, `table:x`, `shared`), `## Blocked by` (tiketi ili „None").

### ADR / Glossary
- Fajlovi u repou (`docs/adr/NNNN-*.md`, `GLOSSARY.md`). Spec i tiketi ih citiraju („ADR 0014").
- **Znanje je isključivo lokalno, po projektu.**

### Veze
| Veza | Značenje |
|---|---|
| Spec → Tiket | roditelj/dete (sub-issue) |
| Tiket → Tiket | `blocked by` — graf zavisnosti (DAG), ne lista |
| Spec → Spec | `blocked by` za ceo feature |
| Touches | dva tiketa sa istim ključem **ne idu paralelno**. Nije zavisnost, nego zabrana istovremenog rada |

### Stanja tiketa
| Stanje | Uslov | Boja | Oblik (nikad samo boja) |
|---|---|---|---|
| Blokiran | neki blocker nije zatvoren | siva `#8A8A90` | isprekidan krug |
| Spreman (frontier) | otvoren + `ready-for-agent` + svi blokeri zatvoreni | ljubičasta `#B69CFF` | prsten |
| U toku | sandcastle ga gradi (implement → review → fix → merge) | žuta `#F2B45A` | poluprazan krug |
| Pao / BLOCKED | agent nije uspeo; komentar sa razlogom | crvena `#FF8A80` | krug sa ✕ |
| Gotov | merge-ovan u lane i zatvoren | zelena `#5CC98B` | krug sa ✓ |

Triage labeli: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. Sandcastle uzima samo `ready-for-agent`.

### Sesija (chat)
- **Odluka: sesija pripada projektu** (agent čita CLAUDE.md, specove i ADR-ove iz foldera; isto kao Claude Code po direktorijumu). Postoji i **„Bez projekta"** za opšta pitanja.
- Sesija može biti vezana za spec/tiket/ADR (kontekst čipovi).
- **Sandcastle worker NIJE sesija.** Workeri imaju svoj ekran (terminal + logovi).

### Sandcastle run
- Runda = skup tiketa iz frontiera, najviše `max_parallel`, bez preklapanja Touches. Posle runde se frontier pomera.
- Worker = jedan tiket u svom git worktree-u, kroz korake implement → review → fix → merge u lane.

---

## 3. Algoritam runde (dry-run i pokretanje)

```
frontier = tiketi gde: open && label == ready-for-agent && svi blockedBy zatvoreni
zauzeti  = Touches svih tiketa trenutno u toku
runda = []
za t u frontier (sortirano po prioritetu, pa po broju):
    ako |runda| == max_parallel: stop
    ako t.touches ∩ (zauzeti ∪ touches(runda)) != ∅: t.razlog = "Touches X zauzet (#N)"; nastavi
    runda.push(t)
ostali (blokirani) dobijaju razlog: "Blokeri otvoreni: #a, #b"
```

Dry-run vraća: listu „ide sada" sa razlogom zašto sada, listu „čeka" sa razlogom, broj slobodnih slotova i objašnjenje praznog slota. **Isti izlaz hrani i dijalog i pregled runde**, pa se logika ne duplira.

Ako runda već traje, nova runda se **stavlja u red** i kreće sama kad se prethodna završi.

---

## 4. Ekrani (iz dizajna)

Zajedničko na svim ekranima:
- **Gornja traka**: birač projekta (folder · putanja · izvor Lokalno/GitHub), tabovi kao u Warpu (obojeni, `+`), „N odluka čeka" (vodi na Kanban), „Komande ⌘P", izbor agenta, avatar.
- **Leva traka aktivnosti** (7): Chat · Graf · Kanban · Sandcastle · UML · Biblioteka · Sesije.
- **Statusna traka**: grana/lane, stanje runde, konekcija agenta, terminal (⌃`).

| # | Ekran | Šta sadrži |
|---|---|---|
| 1 | **Chat + artefakti** | Levo kao Claude/ChatGPT: Nova sesija (⌘N), pretraga, sesije projekta (Danas/Juče), specovi sa tiketima. Sredina: chat (baloni, sažeti koraci alata, kartice artefakata), unos sa prilogom, `/ skill`, kontekst čipovima. Desno: panel artefakata sa tabovima (spec.md, ADR, kod, graf), Pregled/Uredi, diff izmena od agenta (Odbaci / Prihvati i sačuvaj), **dugme „Pokreni sandcastle"**. Desno, ispod artefakata: **terminal** (tabovi Terminal/Problemi, više shell-ova, ⌘I „pitaj agenta o izlazu"). Terminal nikad ne pokriva chat; chat je uvek pune visine. |
| 2 | **Graf tiketa i runda** | DAG po specu: frontier istaknut, blokirani zatamnjeni, isprekidana ivica = blocker otvoren, napomena o Touches sukobu. Desno pregled runde: ide sada (sa korakom), čeka (sa razlogom), palo (komentar + „Vrati u ready"). „Pokreni rundu N…" otvara dijalog. |
| 3 | **Kanban + lane i PR** | Kolone po stanjima, kartice sa Touches i korakom. Desno: lane → master, draft PR, merge-ovani tiketi, „Treba tvoja odluka", palo, „Merge u master" zaključan dok ima otvorenih tiketa. |
| 4 | **Kod kao UML** | Klasni dijagram (OMG UML 2.5: asocijacija, zavisnost, realizacija, kompozicija), isticanje klasa koje dira izabrani tiket, inspektor (zavisnosti, tiketi, spec, ADR). Tipovi: klasni, komponente, paketi, sekvenca, stanja. Izvoz `.puml` / `.xmi`. |
| 5 | **Biblioteka** | Tabovi Znanje / Skillovi / Pravila. Znanje = samo projekat. Skillovi i pravila = **Projekat** (`.claude/`) + **Globalno** (`~/.claude/` ili folder drugog agenta, birač agenta). Pregled ADR-a, „Citiraju ga", glossary pojmovi, koliko ulazi u kontekst agenta (uvek / kad se pomene / nikad). |
| 6 | **Sesije** | Istorija kao u chat aplikacijama: velika pretraga, filteri Svi projekti / Ovaj projekat / Bez projekta / Skillovi, grupe po datumu, uz svaku projekat+izvor, spec, agent, vreme. Desno filteri po projektu, specu, agentu. |
| 7 | **Komande ⌘P** | Paleta: grupe od 2–3 akcije (Sandcastle, Specovi i skillovi, Tiketi), prečice. |
| 8 | **Pokretanje: dry run** | Dijalog: komanda `--dry-run`, tabela tiketa (Touches, zašto sada), šta čeka, upozorenje ako runda već traje, „obavesti me", Otkaži / **Pokreni u pozadini**. |
| 9 | **Sandcastle** | Levo workeri po rundama (u toku / u redu / završene), „Zaustavi rundu". Sredina: terminal izabranog workera u blokovima (implement, testovi, review uživo), koraci, „Preuzmi u chat", uputstvo workeru. Desno: logovi runde uživo, filteri Agent/Git/Testovi/Greške, izvoz `.log`. |
| 10 | **Novi projekat** | Onboarding kao grill, 7 pitanja jedno po jedno (izvor, agent, paralelno, merge, ADR/glossary, skillovi/pravila, triage), preporuke, „preskoči", desno `project.yaml` se popunjava uživo + šta je pronađeno u repou. |

Prototip tok: Graf → „Pokreni rundu 4…" → dijalog → „Pokreni u pozadini" → Sandcastle. Iz chata: „Pokreni sandcastle" na specu → dijalog.

---

## 5. Onboarding novog projekta (pitanja)

1. Gde žive specovi i tiketi? (lokalno u repou / GitHub issues; predlog na osnovu git remote-a)
2. Koji agent gradi tikete? Da li drugi agent radi review?
3. Koliko tiketa paralelno? (1 / 2 / 4; Touches se uvek poštuje)
4. Ko merge-uje lane u master?
5. Gde su ADR-ovi i glossary? (napravi ako ne postoje)
6. Koji skillovi i pravila važe u projektu (pored globalnih)?
7. Ko daje `ready-for-agent`?

Pre pitanja aplikacija skenira repo: git remote, stack (npr. `server/` Symfony, `web/` Next.js), postojeći `CLAUDE.md`, `.claude/skills/`, `docs/adr/`.

---

## 6. Dizajn sistem

- **Izgled**: inspirisan Warpom (ne kopija): neutralna skoro crna, ravne površine sa tankim obrubom, blokovi u terminalu/chatu, jedan akcenat.
- **Tokeni**: `bg #0F0F10`, `panel #141415`, `raised #1E1E20`, `border #29292C`, `text #EDEDED`, `muted #A1A1A6`, `faint #8A8A90`, `accent #4CC9F0` (samo akcije, linkovi, selekcija), statusi iz tabele u sekciji 2. Izvor: lokalno = folder ikonica (zelenkasto), GitHub = oblak ikonica (neutralno).
- **Fontovi**: Inter (UI), Geist Mono (kod, terminal, ID-jevi).
- **UX pravila** (iz `ux-laws` skilla, revizija 45 → ~52/60):
  - jedna boja = jedno značenje (akcenat ≠ status),
  - stanje nikad samo bojom (oblik + tekst za čitač ekrana),
  - mete ≥ 32 px,
  - jedna glavna akcija po pogledu,
  - nedovršeno uvek vidljivo („N odluka čeka", palo),
  - ništa ne izgleda klikabilno ako ne radi; onemogućeno dugme objašnjava zašto.

---

## 7. Predlog tehnologije

| Sloj | Predlog | Zašto |
|---|---|---|
| Shell | **Electron** + React (TypeScript) | Terminal traži `node-pty`; u Electronu je to najmanje trenja. Tauri je opcija ako je bitna veličina aplikacije, ali PTY i sidecar procesi su više posla. |
| UI | React, Tailwind ili CSS varijable iz tokena | Poklapa se sa tvojim Next.js/React iskustvom. |
| Editor | Monaco (diff, markdown, PHP/TS) | Ugrađen diff za „izmene od agenta". |
| Terminal | xterm.js + node-pty | Standard za IDE terminale. |
| Graf | React Flow + ELK/dagre layout | DAG tiketa sa ortogonalnim ivicama. |
| UML | Parser koda → JSON model → ELK layout → SVG; PHP: `nikic/php-parser`, TS: TypeScript compiler API | Najteži deo; videti rizike. |
| Git | `simple-git` + `git worktree` | Worktree po workeru. |
| GitHub | Octokit (REST + GraphQL: issues, labels, sub-issues, PR) | Sub-issues za spec → tiket. |
| Lokalni izvor | markdown + YAML frontmatter u repou | Spec/tiket = fajl, diff-abilno. |
| Stanje aplikacije | SQLite u `~/.specwright/` (sesije, keš issue-a, logovi runde) | Sesije po projektu, brza pretraga. |
| Agent | adapter po agentu (sekcija 8) | Claude Code, Codex, … |

---

## 8. Integracija agenta

Interfejs (isti za sve agente):

```ts
interface AgentAdapter {
  id: 'claude-code' | 'codex-cli' | string
  configDirs(): { global: string; project: string }   // ~/.claude, ./.claude
  listSkills(scope: 'global' | 'project'): Skill[]
  listRules(scope: 'global' | 'project'): Rule[]
  startSession(opts: { cwd: string; context: ContextRef[] }): Session   // stream poruka + tool eventi
  runTask(opts: { cwd: string; prompt: string; skill?: string }): RunHandle // za sandcastle korake
}
```

- **Claude Code**: headless režim (`claude -p` sa JSON/stream izlazom) ili Claude Agent SDK (TypeScript). SDK daje strukturirane tool evente za kartice „koraci alata" i artefakte. *Pre implementacije proveri aktuelne flagove i SDK API.*
- **Codex CLI**: isti adapter, drugi `configDirs` i parser izlaza.
- **Skillovi** = folderi sa `SKILL.md` (projekat + globalno). Slash komande u unosu ih pozivaju.
- **Artefakti u chatu**: kad agent piše ili menja fajl (spec, ADR, kod), IDE pravi karticu i otvara fajl desno sa diffom. Prihvati = upis na disk ili GitHub.

---

## 9. Sandcastle integracija

Pretpostavka iz razgovora: sandcastle već postoji kao `pnpm sandcastle --spec N` (sa `--dry-run`).

Potrebno od sandcastlea (ili omotača oko njega):
- `--dry-run --json`: runda, čeka (razlog), slotovi.
- **mašinski čitljiv event stream** (JSONL): `round.start`, `worker.start`, `step.start/finish` (implement/review/fix/merge), `test.result`, `worker.failed` (razlog), `worker.merged`, `round.finish`. Ekran 9 je samo prikaz tog streama; logovi idu u `.sandcastle/logs/run-N.jsonl`.
- **PTY izlaz po workeru** (za terminal blokove) odvojen od event logova.
- Kontrole: zaustavi rundu/workera, pošalji uputstvo workeru, „preuzmi u chat" (otvara sesiju sa kontekstom workera).
- Red čekanja: nova runda dok stara traje.
- Obaveštenja: runda završena, tiket pao, nova odluka.

Ako postojeći sandcastle ne daje JSON, prvi korak je dodati `--json` / `--events` u njega, a ne parsirati tekst.

---

## 10. Plan isporuke

**v0.1: čitanje i chat (bez gradnje)**
- Projekti: otvaranje foldera, `project.yaml`, birač projekta.
- Izvor: lokalni markdown parser + GitHub čitanje (issues, labels, sub-issues).
- Ekran 1: chat sa Claude Code adapterom, sesije po projektu (SQLite), artefakti read-only, terminal.
- Ekran 2: DAG + izračun stanja i frontiera (read-only).

**v0.2: specovi i tiketi**
- Uređivanje speca u editoru, diff izmena od agenta, upis na disk/GitHub.
- `/grill-with-docs`, `/to-spec`, `/to-tickets` iz unosa; potvrda liste i zavisnosti pre objave.
- Kanban, Biblioteka (znanje lokalno, skillovi/pravila projekat + globalno).
- Onboarding novog projekta.

**v0.3: sandcastle**
- Dry-run dijalog, pokretanje u pozadini, red runde.
- Ekran Sandcastle (workeri, terminal po workeru, logovi, kontrole).
- Lane/PR panel, „Treba tvoja odluka", obaveštenja.

**v0.4: kod**
- UML iz koda (PHP prvo), isticanje po Touches/tiketu, izvoz PlantUML/XMI.
- Codex adapter, paleta komandi ⌘P kompletna.

---

## 11. Rizici i otvorena pitanja

- **UML iz koda** je najveći posao (parsiranje, layout, veze). Krenuti od klasnog dijagrama za jedan namespace, generisati na zahtev.
- **Touches ključevi** moraju biti dosledni. Treba validacija pri `/to-tickets` (nepoznat ključ = upozorenje).
- **Sinhronizacija GitHub ↔ lokalni keš**: polling ili webhook? Rešavanje konflikta kad se issue menja i na GitHubu i u IDE-u.
- **Sandcastle**: da li ostaje zaseban CLI (IDE ga poziva) ili se logika runde seli u IDE? Preporuka: CLI ostaje izvor istine, IDE prikazuje.
- **Sesije bez projekta**: koji kontekst dobijaju (samo globalni `~/.claude`)?
- **Više agenata u jednoj rundi** (build Claude, review Codex): kako prikazati u terminalu workera.
- **Vlasništvo**: „svaki dev vidi i pokreće samo svoje specove". Za GitHub preko assignee; za lokalni izvor treba polje `owner` u frontmatter-u.
- **Ime proizvoda** i licenca fontova/ikonica pre javnog izdanja.

---

## 12. Prateći materijal iz sesije

- **`ux-laws` skill** (predložen u ovoj sesiji): savetnik, revizija /60, checklist od 12 tačaka. Koristiti pri svakom novom ekranu.
- **Dizajn**: 10 artboarda na kanvasu (link na vrhu). Ekrani su HTML maketa, ne produkcioni kod, ali tokeni, raspored i tekstovi se mogu preneti 1:1.
