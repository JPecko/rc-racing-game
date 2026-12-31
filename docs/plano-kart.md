# Kart 125 cc — levantamento das constantes de escala e plano por fases

Estado (2026-12-29): decisões D1–D5 aceites (as recomendações). **Fases 1 e 2 feitas e aceites** (conduzido à mão: "parece giro, um bom primeiro teste"); fase 4 feita, à espera da tua opinião; a seguir, as fases 3 e 5.
Base: `main` em 0e0acec.

## 0. Conclusões do levantamento

1. **O mundo já está em metros reais.** O buggy 1/10 mede 0,43 m numa pista de 3,2 m, com um palanque de 3,65 m e árvores de 5–9 m. O cenário, o céu, o sol, a vegetação e o palanque já estão à escala humana e servem o kart sem alterações. O que muda são as constantes **relativas ao veículo** (câmara, pó, marcas, barreiras, corretores, colisões) e as **regras das pistas** (larguras, raios, comprimentos).
2. **Não há um fator de escala único.** Do RC para o kart: o comprimento do veículo ×4,2, a largura ×4,8, a velocidade máxima ×1,6, a largura da pista ×2,5 e o comprimento da volta ×3–5. Multiplicar tudo por um "SCALE" dá resultados errados. Cada disciplina tem de ter os seus valores explícitos.
3. **O modelo de pista tem a barreira encostada à borda** (`halfWidth` = barreira, e o corretor fica encostado a ela). Um kartódromo tem asfalto, um corretor largo na borda, escapatória (relva ou gravilha) e só depois a barreira de pneus. Esta é a maior mudança estrutural fora da física (ver decisão D1).
4. **`Car` é específico do RC** (variador ESC com marcha-atrás, 4WD, suspensão de 2.ª ordem, gyro do recetor). O kart é outro veículo: eixo traseiro rígido, motor com embraiagem centrífuga, travão só atrás e sem marcha-atrás. Proposta: uma interface `Vehicle` comum e uma classe `Kart` nova. Não mexer na lógica do `Car`.
5. **A simulação RC é caótica** (uma diferença de 1e-9 na massa muda os resultados do keyboard-lap). Qualquer refactor da fase 1 tem de deixar o RC **bit a bit igual**, e isso verifica-se com um teste de traço dourado antes de mexer.
6. Há **15 ficheiros** que importam `BUGGY_1_10` (13 scripts, `game.ts` e `validate.ts`). `trackWidth/2` está repetido em `game.ts` (pó), `surfaceSampler.ts` e `skidMarks`, e o kart tem vias diferentes à frente e atrás.

## 1. Levantamento por categoria

Legenda da coluna "Ação": **=** fica igual (escala humana ou neutro); **D** passa para a configuração da disciplina; **V** pertence ao modelo do veículo; **T** depende do modelo de pista (D1).
Os valores do kart são **pontos de partida aproximados**, a afinar.

### 1.1 Física do veículo — `src/physics/car.ts`

| Constante | RC | Kart (partida) | Ação |
|---|---|---|---|
| mass / inertia | 1,75 kg / 0,032 | ~160 kg com piloto / ~40 kg·m² | V |
| cgToFront / cgToRear | 0,165 / 0,115 | ~0,60 / ~0,44 (≈42/58) | V |
| trackWidth (único) | 0,25 | à frente ~1,15, atrás ~1,40 → **posição por roda** | V |
| cgHeight | 0,04 | ~0,28 (o piloto é metade da massa) | V |
| wheelRadius | 0,042 | à frente 0,128, atrás 0,14 | V |
| halfLength / halfWidth (colisão) | 0,215 / 0,145 | ~0,92 / ~0,70 | V |
| motorForce / topSpeed (força linear) | 26 N / 20 m/s | curva de binário por rpm, relação fixa, ~33 m/s (≈119 km/h) | V |
| ESC: reverse*, dragBrake | marcha-atrás | **sem marcha-atrás**, travão-motor de 2T | V |
| frontDrive / frontBrake | 0,4 / 0,55 | 0 / 0 (tração e travão só atrás) | V |
| suspensão (pitch/rollFreq, ζ, direct) | 4 / 4,5 Hz, 0,5, 0,25 | chassis rígido: transferência quase direta + "jacking" do caster | V |
| tireB/C/μ, loadSens, falloff | afinados para pinos | slicks: μ ~1,7, queda suave | V |
| dragCoef | 0,012 | ~0,45 (½·ρ·CdA, com piloto) | V |
| yawGyroGain, stabilityGain | gyro do recetor | **0** (um kart não tem gyro) | V |
| piso de velocidade do slip angle `max(|wu|, 1.2)` | 1,2 m/s | ~2 m/s | V |
| `tanh(wu / 0.3)` (travão/rolamento) | 0,3 m/s | ~0,5 | V |
| stabFade 2→8 m/s, yawGyro `u > 2` | | não se aplica | V |
| bodyPitch/Roll ×0,006/0,007, clamp 0,11 | visual | inclinação visual do piloto | V |
| `PHYSICS_DT` (game.ts) | 1/360 | 1/360 ao nível exterior + subpassos do eixo (ver fase 2) | = |

### 1.2 Pisos — `src/physics/surfaces.ts`, `src/audio/soundModel.ts`

| O quê | Problema | Ação |
|---|---|---|
| `SURFACES` (grip, stiffness, slideRatio, rolling) | afinados para pneus de pinos de 1/10 ("terra: não mexer") | **D**: tabela por disciplina; os `SurfaceId` são partilhados |
| kart: asfalto | referência (grip 1) | D |
| kart: corretor | ~0,85, trepida | D |
| kart: relva ou gravilha da escapatória | ~0,45 / ~0,35, muita resistência ao rolamento | D |
| `TYRE_PROFILES` (som por piso) | frequências do pneu RC | D (fase 5) |
| `KERB_STRIPE` 0,5 (som) ↔ risca de 0,25 m (`trackFeatures.ts:14`) | ligados entre si | D (kart ~1 m por risca) |

### 1.3 Pista — `src/track/track.ts`

| Constante | RC | Kart | Ação |
|---|---|---|---|
| `KERB_WIDTH` | 0,32 | ~1,0 | D |
| `KERB_AUTO_RADIUS` | 6,5 | ~25 | D |
| extensão do corretor auto `0.6` m | 0,6 | ~3 | D |
| corretor encostado à barreira (`lateral > halfWidth − KERB_WIDTH`) | | na borda do asfalto | **T** |
| `SAMPLE_SPACING` | 0,2 | 0,2 (5–6 mil amostras, aceitável) ou 0,4 | = / D |
| janela do `query` `w = 60` (±12 m) | | ±12 m chega (0,1 m por passo), mas tem de cobrir a largura total com escapatória | D |
| `CROSSING_CLEARANCE` / `TUNNEL_LENGTH` / `OVERLAP_MARGIN` | 0,55 / 9 / 1,5 | ~3,5 / ~25 / ~4 | D (ver D5) |
| ponte (`bridge.ts`: deck 0,1, parede 0,15, teto 0,08, guarda 0,24) | escala de maqueta | escala real | D (ver D5) |

### 1.4 Colisões — `src/physics/collision.ts`

| Constante | RC (tubo de PVC) | Kart (pneus ou barreira plástica) | Ação |
|---|---|---|---|
| restitutionSoft / Hard | 0,35 / 0,18 | ~0,25 / ~0,1 | D |
| friction / wheelFriction | 0,7 / 0,2 | ~0,6 / ~0,3 | D |
| contactDrag | 1,5 /s | ~1 /s | D |
| softYawFactor / softSpeed / hardSpeed | 8 / 1,5 / 8 m/s | ~5 / ~3 / ~14 m/s | D |
| `HARD_SPEED` / `RESTING_SPEED` | 10 / 0,5 | ~18 / ~1 | D |
| `SLOP` | 0,002 | ~0,005 | D |
| 8 pontos de contacto (cantos, para-choques, ilhargas) | | servem; as rodas do kart saem da carroçaria (pontos nas rodas) | V |
| reposição se `lateral > halfWidth + 1` (game.ts) | +1 m | +3 m | D |
| salto visual `impact > 0.6`, `min(0.7, …·0.25)` (game.ts) | | um kart quase não salta: valores mais baixos | D |

### 1.5 Câmaras — `src/render/cameraRig.ts`

| Constante | RC | Kart | Ação |
|---|---|---|---|
| perseguição: dist `2.6 + 0.04·v` | | ~4,2 + 0,05·v | D |
| altura `1.55 + 0.02·v` | (um humano a olhar para o RC) | ~1,5 + 0,01·v (câmara baixa) | D |
| ponto à frente 1,2, olhar a 0,1 m | | ~3, a ~0,5 m | D |
| fov 58 | | ~62 | D |
| câmara de bordo (nova) | — | capacete a ~0,9 m, fov ~75 | D (fase 4) |
| palanque: altura 3,65, zoom `900/(d+8)` [18–55] | | serve (é a câmara "TV"); o zoom fica mais largo | = / D |
| vista de cima: altura 16, `+4` | | ~60, +15 | D |
| túnel: lead `2.5 + 0.25·v`, `halfWidth − 0.15`, altura 0,33 | | só com cruzamentos (D5) | D |
| near/far 0,05 / 500 | | 0,1 / 1500 | D |

### 1.6 Efeitos e render

| Ficheiro / constante | RC | Kart | Ação |
|---|---|---|---|
| `dust.ts`: tamanho 0,05–0,11, espalhamento 0,04, vel. ±0,6, subida 0,3–0,8, crescimento 0,32/s, `scale 600` | | ×3–4; quase nada no asfalto, muito na relva | D |
| `game.ts emitDust`: `slip − 0.5`, `speed·0.01`, 120 /s | | `speed·0.004` (a velocidade é maior) | D |
| `skidMarks.ts`: `TIRE_W` 0,04, `SEG_LEN` 0,05, `MAX_SEGMENTS` 6000 | | pneu de 0,20 m atrás e 0,13 m à frente, segmento de 0,15 m | D |
| `trackMesh.ts`: `BARRIER_R` 0,07 (tubo), textura de 1 m | | parede de pneus ~0,6 m de altura (malha nova) | D / T |
| `trackMesh.ts`: linha de corrida desenhada `A = halfWidth − 0.4`, desfoque 1,5 / 3 / 1 m | | margens ~1 / 4 / 8 / 3 m | D |
| `racingLine.ts`: margin 0,35, span 1,2, w 0,8 | | margin ~0,7 (meia largura do kart), span ~4 | D |
| `puddlePlacement.ts`: `BARRIER_R` 0,07, raio 0,22–0,55, folga 1,5 | | poças de 1–3 m (ou nenhumas no kart v1) | D |
| `carMesh.ts`: PIVOT_Y, MAX_PITCH/ROLL/HEAVE, BUMP/DROOP | buggy | `KartMesh` nova | V |
| `reflections.ts`: CAPTURE_HEIGHT 0,1, NEAR 0,05, FAR 150, MAX_LEAD 0,6 | | ~0,5 / 0,1 / 300 / 2 | D |
| `csmCascades.ts`: `CSM_FAR` 180, `SPLIT_FROM` 4, `CASTER_MARGIN` 50 | | ~300, ~8, 50 | D |
| `sunShadows.ts`: `SHADOW_HALF` 11 | | ~25 | D |
| `ground.ts`: R 700, margem de cozedura +80 m, `BAKE_PX` 2048 | | R 1500; com 400 m de lado a cozedura fica a ~0,23 m/px → 4096 ou ladrilhos | D |
| `vegetation.ts`: LOD 26 / 60 m | | ~50 / 120 | D |
| `layout.ts`: vedação +4,5 m, mesas das boxes (3,7 m, −8 m), keepOut | | paddock e boxes de kart, vedação +15 m | D (fase 3) |
| `motionBlur` MAX_BLUR 0,03, `heatHaze` LAYER 0,25 | | servem (são do ecrã ou do ar) | = |
| céu, sol, `SKY_GAIN`, árvores, palanque, materiais | escala humana | servem | = |

### 1.7 Som — `src/audio/`

| Constante | RC | Kart | Ação |
|---|---|---|---|
| `soundModel` motor elétrico (90–1340 Hz, a partir de speed/topSpeed) | brushless | 2T de 4–16 mil rpm, a partir das rpm reais do motor | V (fase 5) |
| `audio.ts` NEAR 3, filtro `/12` m | | NEAR ~6, `/30` | D |
| `impactGain` `(speed − 0.25)/3` | | `(speed − 0.5)/6` | D |

### 1.8 Regras da competição — `src/game/race.ts`

| Constante | RC | Kart | Ação |
|---|---|---|---|
| `GRID_BACK` | 1 m | ~5 m | D |
| COUNTDOWN 3, GO_SHOW 0,8, COAST 2 | | servem (COAST talvez 4) | = |
| `SECTORS` 3, delta, fantasmas (`GHOST_DT` 1/30), pontos, ordem de partida | | servem | = |

### 1.9 Validação de pistas — `src/track/validate.ts` (e `check-track`)

| Constante | RC | Kart (CIK aproximado) | Ação |
|---|---|---|---|
| `LENGTH_RANGE` | 80–700 m | 600–1700 m | D |
| `MAX_AREA` / `MAX_SIDE` | 7500 m² / 170 m | ~200 000 m² / ~500 m | D |
| `TIGHT_MARGIN` / `SECTION_GAP` / `SECTION_ALONG` | 0,6 / 1,5 / 15 | ~1,5 / ~4 (+ escapatórias) / ~60 | D / T |
| `STAND_CLEARANCE` | 1,5 | ~5 | D |
| `CORNER_RADIUS` | 12 | ~45 | D |
| `START_CLEAR` / `START_MAX_CURVATURE` / `START_GRID_STRAIGHT` | 3 / 1/20 / 4 | ~15 / 1/100 / ~40 (grelha) | D |
| `HAIRPIN_TURN_DEG` / `HAIRPIN_MAX_RADIUS` | 150° / 4 | 150° / ~12 | D |
| `LONG_STRAIGHT` / `FAST_CORNER_DEG` / `CORNER_CHAIN_GAP` | 20 / 80° / 8 | ~120 / 80° / ~30 | D |
| `BRAKING_DECEL` / `LOW_BRAKING_FRACTION` | 3 m/s² / 0,2 | ~5 / 0,15 | D |
| perfil de velocidade com `BUGGY_1_10` | | o veículo da disciplina | D |

### 1.10 Editor — `src/editor/`, `src/track/customFormat.ts`, `customTracks.ts`

| Constante | RC | Kart | Ação |
|---|---|---|---|
| `WIDTH_RANGE` | 2,8–6 | 7–12 | D |
| `MAX_RADIUS` / `DEFAULT_RADIUS` | 40 / 3 | ~150 / ~12 | D |
| `START_MARGIN` | 0,5 | ~2 | D |
| `MAX_VERTICES` 60, `MAX_COORD` 1000, `MAX_ZONES` 64 | | servem (talvez 80 vértices) | = |
| vista: escala inicial 6 px/m, zoom 1,2–60, enquadrar ≤ 40, mín. 10 m | | ~1,5 px/m, zoom 0,3–15 | D |
| grelha 1 / 5 / 25 m (de `scale ≥ 5` / `≥ 2.5`) | | 5 / 25 / 100 m | D |
| `VERTEX_PX`, `EDGE_PX`, histórico | ecrã | servem | = |
| modelos Oval / Pavilhão / Lameiro | RC | modelos de kart próprios | D (fase 6) |
| `CustomTrackFile` v1 sem disciplina | | campo opcional `discipline` (sem ele = rc) | D |

### 1.11 Scripts de teste

Os 13 scripts que usam `BUGGY_1_10` também têm números do RC: o keyboard-lap usa `latAccel` 8, `brakeDecel` 8, `accel ≤ 9` e "travar ganha > 1 s"; o bot-lap usa `lat` 9,5; o barrier-touch e o brake-test têm limiares. **Ficam como estão**: são a rede de segurança do RC. O kart terá scripts próprios (ou os mesmos com `--discipline=kart` e limiares da disciplina).

## 2. Arquitetura proposta

```
src/discipline/
  types.ts      Discipline { id, label, vehicle: () => Vehicle, surfaces, camera, fx, barrier,
                             trackRules (validate), editor, race, audio }
  rc.ts         os valores de hoje, copiados tal e qual (a fonte passa a ser esta)
  kart.ts       valores da coluna "Kart"
  index.ts      disciplineOf(trackDef) → def.discipline ?? 'rc'
src/vehicle/vehicle.ts
  interface Vehicle { x, z, yaw, vx, vz, yawRate, steer, speed, forwardSpeed, throttle, brake,
                      reversing, wheels[], wheelPos[] (x, y no referencial do veículo),
                      halfLength, halfWidth, mass, inertia, bodyPitch/Roll/Heave,
                      step(), reset(), collide(), corners(), steerLimit() }
src/physics/car.ts   Car implements Vehicle (lógica intocada; só ganha wheelPos)
src/physics/kart.ts  Kart implements Vehicle (fase 2)
```

- **A escala vem da pista, não de um estado global.** `TrackDef.discipline` dá ao `Track` o seu `rules`, e a colisão, a validação, os pisos e os efeitos leem `track.disc.*`. As funções puras continuam puras e os testes podem correr as duas disciplinas no mesmo processo.
- **As pistas do RC não mudam de dados**: sem o campo, são `rc`. Os fantasmas já são por id de pista, portanto não se misturam.
- **Uma competição é de uma só disciplina** (as listas de pistas filtram-se pela disciplina).

## 3. Fases

### Fase 1 — refactor: disciplina e veículo, RC igual (sem mudar o comportamento)

1. **Traço dourado primeiro** (`scripts/rc-golden-test.ts`, no CI): o buggy com entradas programadas em cada pista, incluindo toques na barreira, travagens, piões e a ponte do Grand Slam. O teste guarda o estado em pontos de controlo (`x, z, yaw, vx, vz, yawRate` em hexadecimal) num JSON e compara **bit a bit**. É gravado **antes** de qualquer mudança.
2. `Vehicle` + `wheelPos`. `game.ts`, `collision.ts`, `slope.ts`, `surfaceSampler.ts`, `skidMarks.ts`, `soundModel.ts` e `cameraRig.ts` passam a usar a interface.
3. `src/discipline/rc.ts` com os valores da secção 1, e os consumidores leem dali. As constantes exportadas que os scripts usam (`KERB_WIDTH`, `WIDTH_RANGE`, `LENGTH_RANGE`, …) continuam a ser exportadas como atalhos para `RC.*`, para não ter de mexer em todos os testes.
4. Tabela de pisos por disciplina (o RC continua a apontar para a `SURFACES` atual).
5. `TrackDef.discipline?` e `CustomTrackFile.discipline?` (opcionais, retrocompatíveis).

**Aceitação:** o traço dourado é idêntico, os 16 testes passam, o build passa e a captura de ecrã não muda. Sem nenhuma diferença visível no jogo.

**Feito:** `npm run rc-golden-test` (local, fora do CI: a vírgula flutuante pode diferir entre plataformas); `src/physics/vehicle.ts`; `src/discipline/` (`types`, `rc`, `index`) com os pisos, a escala da pista, as barreiras, a câmara, o pó e as marcas, o som, as regras de validação, a grelha e os limites do editor; `Track.disc`; `TrackDef.discipline` e `CustomTrackFile.discipline` (opcionais; quando ≠ rc entram na impressão digital; ao importar só se aceitam disciplinas que já existem); a regra `rules.crossings` (uma disciplina sem cruzamentos recusa pontes). Ficam para mais tarde, quando houver kart para ver: o tamanho das partículas de pó (`dust.ts`, `dustVolumetric.ts`), as sombras, o chão, a vegetação, os reflexos e as poças (fase 4); o editor a ler a disciplina do ficheiro (fase 6; os seus limites já vêm de `RC.editor` e `RC.rules`).

### Fase 2 — física do kart: o protótipo (a fase que decide tudo)

**Modelo `Kart`:**
- **Eixo traseiro rígido**, com um estado `ω` comum às duas rodas traseiras. A força longitudinal de cada roda vem do **escorregamento longitudinal** (Pacejka em `κ`), combinada com a lateral. Numa curva, a roda de dentro e a de fora andam a velocidades diferentes, e o eixo "arrasta". É isso que dá a subviragem típica do kart. A equação do eixo é rígida, por isso resolve-se com **subpassos** (≈4 por passo de 1/360) ou por um passo semi-implícito, e a escolha valida-se com um teste de estabilidade.
- **Levantar a roda traseira de dentro**: transferência lateral com o chassis rígido (`h` ~0,28, vias diferentes) mais o **"jacking" do caster**, uma transferência diagonal proporcional ao ângulo de direção e à carga. Quando a carga de dentro chega a 0, a roda deixa de arrastar e o kart vira. Isto **tem de emergir do modelo**, não ser um truque.
- **Motor**: curva de binário por rpm (um X30/Rotax tem o pico por volta das 12–15 mil rpm e banda estreita), embraiagem centrífuga (começa a ~4 mil rpm e prende a ~7 mil) e relação fixa (~12/80). Sem marcha-atrás: com o kart parado, o travão só trava. Há travão-motor ao levantar o pé.
- **Travão só atrás**: bloquear a meio de uma curva dá pião. A travar com o kart direito, o eixo bloqueia antes de a frente fazer muito.
- **Direção para teclado**: os mesmos filtros do RC (rampa, retorno rápido, `steerLimit` pela física), sem gyro.

**Pista de teste:** uma pista de teste (~900 m, 9 m de largura, asfalto e escapatórias, com gancho, chicane, curva rápida e uma reta de ~150 m), construída com o modelo de bordas da decisão D1. Antes disso entra a extensão do modelo de pista (escapatória e corretor na borda do asfalto) e a barreira de pneus simples. Para conduzir: um kart provisório (caixas) com a câmara de perseguição do kart, via `?discipline=kart` ou `?track=kart-teste`.

**Testes (`scripts/kart-*.ts`):**
- velocidade máxima de 110–125 km/h e 0–100 km/h em 4–6 s;
- travagem a direito de 1,0–1,3 g sem pião, e pião ao travar a fundo em curva;
- lateral em regime de 1,7–2,1 g;
- a roda de dentro levanta acima de uma dada brecagem e aceleração lateral; com o levantar desligado, o kart subvira claramente (prova que o mecanismo conta);
- estabilidade do eixo (sem oscilações a 1/360 com subpassos);
- keyboard-lap na pista de teste, com "travar ganha" e mediana;
- toques na barreira como no RC (abanam o kart e só rodam a alta velocidade).

**Afinação à mão contigo:** `?kart=<json>` para mudar parâmetros sem build, e um painel `?stats` com as rpm, a carga das 4 rodas e o `κ` do eixo. Os critérios de condução da memória (agilidade, travagem que conta, trail braking, retorno rápido) aplicam-se também aqui.

**Aceitação:** os testes passam, e tu dizes que "parece um kart". Sem isso não se avança para a arte.

**Feito:** `src/physics/kart.ts` (`Kart`, `KART_125`), `src/discipline/kart.ts` (pisos, escala, barreiras, câmara, regras), escapatória na pista (`TrackDef.runoff`, `Track.barrierHalf`), a pista de teste `kart-teste` (no menu do contrarrelógio, no grupo "Kart 125 (protótipo)"), o kart provisório (`kartMesh.ts`), a troca de veículo e malha ao mudar de disciplina, `?kart=<json>`, `?debug` (o jogo em `window.rcGame`, para ver `rcGame.car.rpm`, `.wheels`, `.lifted`, `.clutchLocked` na consola) e `npm run kart-test` (no CI; o `check-track` valida também as pistas de kart). O painel `?stats` com rpm e cargas fica para a fase 4, com o HUD do kart.

Números (e onde se afastam do previsto):
- máxima 112 km/h; 0–100 em 7,9 s. Os 4–6 s previstos eram otimistas para um 125 de transmissão direta, que chega aos 100 já perto da máxima; o teste aceita 6–9,5 s;
- travagem a fundo 0,9 g a direito. Com travão só atrás, o limite é o grip do eixo traseiro, seja qual for o binário; 1,0–1,3 g só com travões à frente, que só os KZ de caixa têm. Travar a fundo em curva solta a traseira (β ~30°) sem pião súbito;
- lateral 1,87 g num raio de 12 m, com a roda de dentro no ar; sem levantar, o eixo rígido dá pião com gás nas curvas lentas;
- direção a fundo ao teclado de 30 a 80 km/h, com e sem gás: nunca pião;
- volta ao teclado na pista de teste em ~56 s sem tocar nas barreiras. Ir sempre a fundo atola o kart na relva e na parede de pneus: a relva tem `rolling` 0,2 (com 0,09, ir a fundo pela escapatória ganhava 3,6 s a quem travava);
- parede de pneus: um raspão a 5° perde 6 % da velocidade; a 35° e 30 km/h perde 77 %. O `contactDrag` é 0,3: com 1, um raspão a 30 km/h tirava mais de metade da velocidade.

**Primeira condução (tu, 2026-12-29):** aceite como primeiro teste, mas fácil demais de guiar. Para afinar mais tarde (não bloqueia as fases 3–5):
- a apertar a curva a mais velocidade, o kart deve derrapar um pouco mais (hoje agarra quase até ao fim e o `steerLimit` não deixa pedir demais). Por onde começar: `steerSlipShare` maior (deixa passar mais ângulo além do limite), menos `rearGrip` relativo à frente, ou `slideRatio` do asfalto mais baixo, verificando sempre que a direção a fundo ao teclado não dá pião súbito;
- pôr rodas fora da pista (corretor largo e relva) deve fazer o kart fugir mais: menos grip e mais escorregamento na relva (`grass.grip`/`slideRatio`), com mais diferença de grip entre o lado de dentro e o de fora quando só duas rodas saem.

A validação de pistas usava espaçamentos do RC fixos no código (a janela da curvatura a ±1 m e os raios a ±5 amostras de 0,2 m), o que via ganchos de 12 m como "6 m". Passou a vir de `track.curvatureWindow` (RC: 1 m, kart: 4 m); para o RC as contas são as mesmas, bit a bit (`rc-golden-test`). As áreas, as distâncias entre secções e o palanque passaram a contar até às barreiras, por causa da escapatória.

### Fase 3 — uma pista de kart a sério

Preciso do teu briefing (como fizeste com as pistas 1–3): comprimento, carácter e piso das escapatórias. Inclui a validação com as regras do kart, o `check-track` com `--discipline`, o keyboard-lap com "travar ganha > 1 s", o paddock, as boxes, a vedação e as bancadas, e a cozedura do chão adaptada.

Briefing (tu): "pode ser muito fiel ao Kartódromo Internacional de Palmela".

**Feito:** a pista `kart-palmela` ("Kartódromo de Palmela", `src/track/defs/kartPalmela.ts`, no grupo "Kart 125 (protótipo)" do contrarrelógio), reproduzida do OpenStreetMap. A volta completa são as vias `highway=raceway` 360618173 → 360618174 → 360618176 → 128947452 → 360618175, que fecham sem folgas e medem 1260,9 m (o KIP anuncia 1270 m e 10 m de largura constante). As outras vias são as ligações da configuração curta (128947431, 128947466), a via do paddock e as pistas pequenas. O sentido (o dos ponteiros do relógio) e a meta (na reta de poente, ao lado do edifício principal) vêm da imagem de satélite: a linha branca e as marcas da grelha atrás dela. O eixo é um polígono `cantos()` de 45 vértices, ajustado ao OSM por otimização. Desvio do eixo ao OSM: média 0,20 m e máximo 1,6 m; do OSM ao eixo: média 0,23 m e máximo 1,6 m. A volta dá 1259,1 m, menos 0,9 % do que o oficial: o OSM corta as curvas com cordas de ~12 m. Tem 25 curvas, os ganchos com ~9,5 m de raio no eixo, e a reta mais comprida tem ~115 m.

- **Escapatória por amostra** (`Track.barrierAt`). A relva vai até 6 m, mas encolhe onde outro troço passa perto: fica uma parede de pneus a meio, costas com costas, como em Palmela, onde os troços mais juntos estão a 24 m entre eixos. No interior das curvas a barreira não passa de 75 % do raio. A colisão lê a barreira da amostra (`collision.ts`); no RC é sempre `barrierHalf`, bit a bit igual. Com isto a regra `sectionGap` do kart passou a medir entre bordas de asfalto: 6 m, em vez de 4 m somados às escapatórias inteiras. Com a regra antiga, Palmela (e qualquer kartódromo real) falhava.
- **Trajetória e perfil à escala da disciplina** (`racingLine.ts`: vizinhos, curvatura e média ×`curvatureWindow`). Com as janelas do RC, a trajetória de uma pista de 10 m tinha solavancos que davam "curvas" de 2 m de raio e travagens falsas. No kart de teste a volta ao teclado desceu de 56,8 s para 47,3 s.
- **Validação:** `check-track --discipline=kart|rc`. A área e o palanque passaram a ser medidos até às barreiras. Palmela passa sem avisos e trava 30 % do tempo; a volta estimada pelo perfil é de 75 s.
- **Volta ao teclado** (no `kart-test`, que agora corre nas duas pistas de kart): mediana de 1:24,1 sem toques. Ir sempre a fundo dá uma volta em 3 min (atola na relva e bate 25 vezes), por isso travar ganha muito. O tempo é o de um piloto de teclado com a trajetória aproximada; um piloto a sério deve fazer bem menos.
- **Recinto, em dados** (`TrackDef.venue`, gerado do OSM e do satélite):
  - os 18 edifícios do OSM, extrudidos (boxes de 4–5 m, edifício principal de 7 m, o monte da Herdade de Algeruz com telha);
  - o paddock de betão e o parque, pintados no chão;
  - as ligações fechadas, a via das boxes, a pista de iniciação, as pistas de poente e as estradas (Rua Principal de Algeruz e caminhos), pintadas e cortadas onde entrariam na escapatória;
  - a vedação pelo limite do recinto (`leisure=sports_centre`, com 2 m de altura);
  - as searas, as vinhas (com filas de cepas instanciadas), o montado e o prado com sobreiros gerados, e as 29 filas da central solar a nascente;
  - 1224 árvores com o sítio e o tamanho da copa tirados da imagem de satélite;
  - o chão seco do verão, com a faixa regada das escapatórias.
- **Kart, à parte do RC:** bancada de 24 m em frente ao edifício principal (com a câmara "palanque" no topo) e 8 tendas de equipa no paddock, cada uma com um kart no cavalete. O pórtico da partida tem 5,2 m, faixa e cinco pares de luzes. Há parede de pneus pretos com troços pintados, riscas dos corretores de 0,5 m e a borracha da trajetória à largura do kart. As faixas e as bandeiras são de kart. Sem `venue` (o kart de teste), a bancada fica no `driverStand` e o paddock atrás dela.
- **Chão:** perto da pista uma cozedura de 4096² com ~0,1 m/px; à volta, outra de 2048² com 1,8 km de lado. Os dois planos partilham a grelha de 20 m sem se sobreporem. O plano vai até 1,5 km.
- **Efeitos gráficos (nível Alto):** o relevo (POM) do asfalto e da relva da pista funciona à escala do kart. O ar quente funciona por cima do asfalto todo, incluindo a reta. Não há poças: só nascem em terra ou relva da pista, e Palmela é toda de asfalto. As árvores estão fora das escapatórias, para as sombras, a luz pelas folhas e os raios de sol.

Desvios do real e porquê:
- não há corretores do lado de fora nas saídas das curvas, que o real tem: o modelo só admite um corretor por amostra;
- as alturas e as cores dos edifícios são estimadas pelas sombras da imagem de satélite;
- a bancada não está confirmada no real: está onde o edifício principal dá para a reta;
- as vinhas são sebes contínuas e o montado é gerado, não as árvores reais;
- sem linhas de alta tensão;
- as sombras em cascata (`CSM_FAR` 180 m) e o LOD da vegetação continuam com os valores do RC: são da fase 4.

### Fase 4 — kart e piloto, câmaras

`KartMesh` procedimental, no estilo do `buggy.ts`: tubos do chassis, pontões, painel frontal com número, para-choques traseiro, motor, escape, piloto com capacete e fato (cores do jogador), volante e cabeça a acompanhar a direção, e a roda de dentro a levantar visivelmente. Inclui a câmara de perseguição baixa, a de bordo e a do palanque; as marcas e o pó à escala do kart; e o fantasma com a malha do kart.

**Feito:** `src/render/kart/` (`kartModel.ts`: chassis de tubo de 32 mm, nariz, pontões, painel frontal e para-choques na cor do jogador com as placas do número, banco de fibra, coluna e volante com mostrador, pedais, depósito, motor 2T à direita com cilindro, embraiagem, carburador, caixa de ar, radiador à esquerda e mangueiras, escape com câmara de expansão e silenciador, corrente e coroa, eixo de 50 mm com disco e pinça, slicks de 10×4,5" e 11×7,1" em jantes de 5"; `driver.ts`: piloto com fato e capacete na cor do jogador, luvas, botas e viseira) e a `KartMesh` nova. As rodas da frente viram à volta do pino da manga, o volante roda 3× o ângulo das rodas, os braços seguem o volante (cinemática inversa de dois segmentos), a cabeça olha para dentro da curva e inclina-se, o tronco inclina-se com as acelerações, e **a roda de trás no ar levanta mesmo**: a malha lê `Kart.wheels[i].load` (`VehicleMesh.follow`) e o chassis roda à volta do contacto da roda de fora (`?lift=0|1|2` força-o, para capturas). No fantasma, as rodas giram pela distância percorrida.

Câmaras do kart: perseguição baixa (3,4 m + 0,035·v atrás, 1,25 m + 0,006·v de altura, olha 3 m à frente a 0,55 m, fov 62); **bordo** (olho em x −0,24 m e y 0,83 m, dentro do capacete, que se esconde; fov 75; olha 5 m à frente a 0,05 m; a cabeça roda 0,5× a direção e inclina como a malha); palanque com zoom mais largo (`1100/(d + 10)`, 8–55°, olha a 0,3 m); vista de cima a 60 m. A tecla C só passa pela de bordo no kart.

Os efeitos leem `Discipline.fx` (o RC tem os valores de antes, tal e qual): pó ×3 (tamanho, espalhamento, velocidade e crescimento, nas duas versões do pó); marcas de 0,20 m atrás e 0,13 m à frente, com segmento de 0,15 m e corte a 3 m (no RC 0,6 m); sombra do carro com 25 m de meia largura; cascatas até 300 m a partir de 8 m; reflexos com a captura a 0,5 m, recorte 0,1–300 m e avanço até 2 m; LOD das árvores a 50/120 m; sem poças. A desfocagem de movimento passou a refazer a máscara do jogador quando o veículo muda de disciplina e a usar os planos de recorte da câmara atual (o kart usa 0,1–1500 m). Ficam como estavam, porque já estão à escala humana: o ar quente (camada de 0,25 m), os raios de sol, o relevo do piso (POM) e a luz através das folhas.

HUD do kart: conta-rotações por cima da velocidade (zona vermelha a partir das 14 500 rpm) e, com `?stats`, um painel com as rpm, a embraiagem, o acelerador e o travão, o κ do eixo, as acelerações e a carga e o deslize das 4 rodas ("no ar" com carga 0).

Notas para depois: com a direção a fundo a baixa velocidade, o "jacking" põe a 0 N a roda da frente de fora e a de trás de dentro (a malha mostra-o: a da frente sobe 2 cm); o nevoeiro (70–480 m) é o do RC e, numa pista de kart grande, vê-se desde o palanque.

**Piloto v2 — Feito:** `src/render/kart/driverRig.ts` (`KartDriverRig`) e `src/render/kart/driver/`. Corpo de um adulto de ~1,75 m com **esqueleto** (23 ossos: bacia, lombar, peito, pescoço, cabeça, clavículas, braços, antebraços com osso de torção, mãos, dedos, coxas, canelas, pés) e uma malha contínua do fato (sem juntas à vista), sentado como num kart: costas a ~20° encostadas ao banco, joelhos abertos e altos, cotovelos dobrados. Fato com atlas de 1024² (cor com máscara da cor do jogador, normais e rugosidade): trama de sarja, painéis laterais escuros acolchoados com debrum e pesponto, ombros escuros, fecho, emblemas inventados (VELOX, KART 125, bandeirinhas), protetor de costelas por baixo do tecido, pregas na cintura, cotovelos e joelhos, painéis elásticos canelados, punhos e pó nas canelas; brilho de tecido (sheen). Luvas com os quatro dedos à volta do aro, polegar deitado sobre ele, palma de camurça, proteção dos nós e punho com velcro por cima da manga; botas baixas com sola de borracha, tira no peito do pé e cano por baixo da perna do fato; colar de proteção do pescoço; grão do couro (256², repete). Capacete com verniz (clearcoat), casca de laranja, riscos e lascas, desenho na cor do jogador (dois desenhos), queixeira, rebordo de borracha, viseira fumada ou espelhada (azul/dourada) com transparência por Fresnel e reflexos do ambiente, vedante, pivôs, entradas de ar e aileron. **Cinemática inversa**: braços de dois segmentos até ao pulso, com a mão orientada pela tangente do aro onde agarra; a clavícula avança e sobe o ombro quando a mão se afasta (volante a fundo); pernas de dois segmentos até ao tornozelo, com a bola do pé no ponto do pedal (lido a cada frame, o kart pode mexê-lo) e o calcanhar no chão. **Dinâmica** por molas de 2.ª ordem: o tronco inclina-se para fora com a força lateral, para a frente a travar e roda com o volante; a cabeça inclina-se para dentro da curva contra a força lateral, acena a travar e **antecipa a curva** (roda para o vértice pela curvatura da pista ~0,9 s à frente e pela sua derivada, antes do volante); vibração dos corretores e da relva na malha, vento a alta velocidade, respiração e micro-movimentos. **Variações** por piloto (semente + cor): postura, "9 e 3" ou "10 e 2", rotação das mãos, cotovelos e joelhos mais ou menos abertos, ganho e antecedência da cabeça, rigidez do tronco, cabeça de lado, olhadelas por cima do ombro (parado ou em reta) e esticar os dedos; o fantasma vive da pose (direção e a sua velocidade). Câmara de bordo: segue 0,8× a rotação da cabeça (máx. 0,4 rad) e a inclinação filtrada (máx. 0,14 rad), sem olhadelas nem vibração. ~24,7 mil triângulos, 5 chamadas de desenho, texturas geradas uma vez e partilhadas.

**Kart v2 — Feito:** malha refeita com peças à escala de um kart de competição (`kart/kartModel.ts`, `kart/kit.ts`): chassis de tubo de 30 mm dobrado com cordões de soldadura, barra de torção, suportes de chumaceira, placas de manga; motor com cárter, cilindro e cabeça crinkle, vela, carburador, caixa de ar, radiador com mangueiras e braçadeiras; escape em cones soldados com o revenido do calor (aço → palha → bronze → roxo → azul) e silenciador com fuligem e rebites; corrente 219 com 11/79 dentes, carreto e coroa, eixo com chaveta, disco ventilado e furado, pinça e tubo hidráulico; coluna, prato, tirantes com rótulas, mangas com caster/KPI reais; depósito com combustível, mangueiras, cabos, porcas e anilhas; carroçaria com riscos, sujidade e um atlas de autocolantes por kart (`kartDecals.ts`); slicks com letras no flanco, grão e borracha apanhada. Materiais (`kartMaterials.ts`, `kartTextures.ts`): um material "uber" por vértice (16 camadas de albedo/rugosidade/metal/normal procedimentais num `DataArrayTexture`, mais sujidade, borracha e desgaste por vértice), carroçaria e pneus próprios. Animado: direção pela geometria (o prato puxa os tirantes, as mangas rodam no eixo inclinado e levantam o kart), rodas, corrente, carreto e maxilas da embraiagem às rpm do motor, vibração do motor com as rpm, torção do chassis (a roda de trás de dentro levanta e a frente fica plana, também na sombra), compressão dos pneus com a carga e flanco a deformar com a força lateral. Pedais com a face a 38° (`PEDAL_FACE`); `anchors.brakePedal`/`throttlePedal`/`steeringHub`/`steeringBasis` atualizados a cada frame antes do piloto. Orçamento: ~57 mil triângulos e 22 draw calls no kart (sem piloto), texturas partilhadas ~18 MB (com mipmaps) + atlas de autocolantes de ~5,6 MB por kart.

**Cockpit v3 — volante e painel — Feito:** `src/render/kart/dash/`. **Volante** de kart de competição à escala (`wheelModel.ts`, `spec.ts`): aro de Ø 290 mm ao centro (~320 mm por fora dos punhos), tubo de 21,6 mm forrado a borracha com a marca amarela ao meio; **punhos** de camurça (camada nova `L.SUEDE` na textura em camadas: pelo, borbotos, costura e furos da agulha) das 8 às 10 h e das 2 às 4 h, secção oval ergonómica com nervuras para os dedos atrás, apoio da palma, pontas afinadas com degrau e costura cruzada do lado de dentro (linha em geometria); desgaste pela posição (palmas, topo). Prato fundo de alumínio escovado recuado 40 mm, três braços vazados (o polegar assenta nos de lado), furos de aligeiramento, cubo maquinado com 6 parafusos de cabeça cilíndrica, anilhas e porca da coluna; suporte do painel em chapa dobrada; cabo do sensor pela coluna com abraçadeiras. A direção continua pela geometria (3× o ângulo das rodas, prato e tirantes). **Painel** (`dashDisplay.ts`, marca inventada LUMETRA LX-5, desenho próprio): caixa com costas abauladas, rebordo de borracha, 4 botões, parafusos, ficha; vidro com LCD transflectivo positivo (pontos escuros sobre cinzento-esverdeado, lê-se ao sol; luz de fundo fraca afinável) desenhado numa CanvasTexture 512×256 só quando um valor muda, a 10 Hz (temperatura a 1 Hz): conta-rotações em 38 barras, volta atual ao centésimo (na meta fica 3 s parada com "LAP n" e o delta para a melhor), rpm, km/h, última e melhor, delta filtrado (0,35 s), volta n/total, água (modelo térmico com inércia, `engineTemp.ts`: ~42 °C à saída, 50–58 °C a rodar, alarme a 65 °C) e avisos (volta inválida, água quente/fria); 7 segmentos com os apagados ténues, letra 5×7, grelha dos pontos, resto da imagem anterior (tempo de resposta), contraste pelo ângulo de visão; vidro antirreflexo com reflexos do ambiente, dedadas, pó e micro-riscos (`glassTexture.ts`). **12 LED** a cada frame: 10 de rotação (4 verdes, 3 âmbar, 3 vermelhos) das 12 600 às 15 000 rpm, piscam todos a 8 Hz a partir das 15 500; azul = motor frio, vermelho = água quente. Sem mudanças (transmissão direta). **Vibração** (`cockpitShake.ts`), por peça e independente: motor a f = rpm/60 com a curva de ressonância de cada peça (volante 112 Hz, suporte do painel 172 Hz, nariz 58 Hz, painel frontal 78 Hz, tubos 44 Hz) × carga, ralenti áspero; chassis em baixa frequência (osciladores mola-amortecedor) pelo piso × velocidade, pancadas, torção e travagem; no volante o binário torce a coluna, as variações dão coices e a frente a escorregar faz tremer. O volante vibra no grupo (as mãos seguem-no por `anchors.steeringBasis/Hub`); o painel no suporte; tubos, nariz e painel frontal no shader de vértices. Tudo em `?tune` (grupos "vibração: …", "painel: …"); `?cockpitdebug` mostra os sinais num gráfico. Volante + painel ≈ 10,4 mil triângulos e 3 chamadas de desenho; o fantasma tem o painel apagado e parado.

**Cockpit v3 — piloto — Feito:** `src/render/kart/driverRig.ts` e `src/render/kart/driver/` (`hand.ts`, `glove.ts`, `gloveMaterial.ts`, `layers.ts`, `debug.ts`, novos). **Mãos**: 30 ossos novos (53 no total), três falanges por dedo e o polegar; cada falange é tangente ao tubo do aro (raio e espessura lidos de `KartAnchors.steeringRadius`/`steeringRimThickness`, 30 mm por omissão), com a curva do aro e a mão "de lado" (o aro atravessa a palma na diagonal) — os dedos embrulham o aro sem o atravessar e o centro do punho fica sempre no tubo, o que segue o volante (e a vibração que o kart lhe der) sem escorregar. O polegar aponta para o aro pela curva. **Braços**: clavícula, ombro, cotovelo por IK de dois segmentos com o ângulo do cotovelo (à volta do eixo ombro → pulso) a subir/abrir do lado da mão que sobe e com a tensão, o pulso a rodar no aro e na diagonal para ficar perto do neutro (flexão/desvio < ~25° com o volante a fundo), osso de torção do antebraço. **Luvas** (malha própria): palma, costas com nós dos dedos e tendões, dedos e polegar com as polpas achatadas contra o aro, punho comprido com tira de velcro na cor de destaque; atlas de 1024² (microfibra nas costas com painel almofadado e pesponto, nervuras de silicone nos nós, bordado VELOX, perfurações nos dedos; camurça na palma com reforço cosido, pontos de silicone, gasta onde o aro roda; tiras de silicone nas polpas, pó nas pontas; costuras laterais; neoprene e canelado no punho); rugas nos vincos pelo fecho da mão (uniforme por mão), oclusão de contacto entre os dedos e contra o aro, brilho de tecido. **Animação por camadas** (`layers.ts`, molas de 2.ª ordem com freq/amortecimento/ganho cada uma, todas no `?tune`): tensão muscular (força lateral, travão, contrabrecagem, binário, deslize da frente; o braço de dentro aperta mais), tronco, peito, cabeça (rotação/antecipação, inclinação, aceno, posição — o pescoço cede às forças e salta nos corretores), olhar, ombros, cotovelos, pulsos, aperto (comprime e fecha os dedos), dedos (reajustes em cascata em reta, parado e depois de pancadas fortes; micro-movimentos), binário (a variação empurra os cotovelos, o deslize faz tremer), impactos (bacia, vibração do piso e do motor). **Olho** (`DriverRig.eyePose`): no referencial do chassis, eixos do kart (+X para onde olha, +Y cima, +Z direita), já com a inclinação de repouso do olhar (0,155 rad para baixo, como a câmara antiga); a cabeça contraria a arfagem e o rolamento do chassis (estabilização 0,6), a vibração quase não chega ao olho (12 %) e o olho filtra a posição e a orientação (3,2 Hz); "intensidade do movimento da cabeça" e "olho segue o corpo" no painel. `headYaw`/`headRoll` continuam (no referencial do chão, sem a estabilização). `?cockpitdebug`: alvos do IK (aro, pulso, cotovelo, ombro), direção do cotovelo, pulso e articulações dos dedos coloridos pelo limite, tensão por braço, vetor das acelerações, binário e velocidade do volante em arcos, barras e histórico dos sinais (vibração, pancada, rugosidade, deslize, aperto, contrabrecagem, tensão) e os eixos do olho. Orçamento do piloto: ~28 mil triângulos, 6 chamadas de desenho, um atlas novo de 1024² (cor, normais, rugosidade), sem alocações por frame.

**Cockpit v3 — câmara, luz, ambiente e som — Feito:** **câmara de bordo** (`render/cameraRig.ts`, `render/onboardHead.ts`) sobre o olho do piloto (`KartMesh.eyeWorld`: a pose do olho do rig, já filtrada a 3,2 Hz e com a cabeça a contrariar 60 % da atitude do chassis). Não se junta mais nenhum filtro (sem atraso): tira-se só mais uma parte da atitude do chassis ao horizonte (+25 % da arfagem, +30 % do rolamento: fica ~15 % e ~10 %) e metade do salto do olho quando a roda de trás levanta (o olho, 0,8 m acima do eixo, subia e andava de lado 2–3 cm de repente). Sem o rig (ou com uma pose absurda) usa a posição de série com um modelo de cabeça próprio: inércia numa mola de 1,8 Hz (14 e 9 mm/g, máx. 3 cm), aceno de 0,6°/g, solavancos de alguns mm nos corretores e trepidação na relva, e o horizonte com só 10–15 % da atitude lenta do chassis. O tremor rápido fica no kart e no volante. Sem zoom pela velocidade. A câmara olha 0,05 rad (~3°) mais para baixo do que o olho em repouso, para o volante, o painel e as duas luvas ficarem no quadro, com os antebraços a entrar pelos cantos de baixo. No banco de ensaio (kart, bot e malha reais em Palmela, 60 Hz, `_shots`) o horizonte desvia-se ≤ 0,7° da inclinação da cabeça e a cabeça anda ≤ 4 cm na horizontal e ≤ 2 cm na vertical. **Definições** no menu ("Câmara de bordo", `ui/onboardSettings.ts`, gravadas em `rc.onboard` e aplicadas logo): campo de visão (55–100°), altura dos olhos (±8 cm), posição no banco (±10 cm) e movimento da cabeça (0–150 %: escala o que a câmara leva do movimento da cabeça à volta da pose média; a animação do piloto, que se vê na perseguição, continua com `piloto · cabeça/intensidade`). **Luz**: na câmara de bordo o mapa de sombras do carro aperta-se a ±5 m do cockpit (≈5 mm por texel: braços e mãos com sombras nítidas nas luvas, no volante e no painel; só com as sombras em cascata); passe `post/cockpitLight.ts` só na câmara de bordo com oclusão ambiente e sombras de contacto pela profundidade nos píxeis a menos de 2,2 m, e um véu leve do sol na viseira; **adaptação do olho** (`post/eyeAdaptation.ts`, kart): luminância média com peso ao centro, toda na GPU, −0,4 a +0,6 EV, abre em ~1,8 s na sombra e fecha em ~0,8 s ao sol, antes do mesmo ACES; o RC fica igual (a adaptação e a luz do cockpit desligadas, a mesma imagem). **Ambiente**: detritos dos pneus (`fx/debris.ts`: borracha a deslizar forte, relva e terra fora de pista, também dos fantasmas), pó acumulado no cockpit (`Debris.dirt`, 0..1, entregue a `setDirt` da malha se a houver) e ar quente a tremer na pluma do escape (`post/heatHaze.ts`, visível na perseguição). **Som de bordo** (`audio/cockpitSoundModel.ts`): motor à direita e perto (estéreo, graves +3 dB, agudos −4 dB), corrente (11 dentes × rotação), matraquear do chassis e da direção, arrastar dos pneus da frente, pancadas dos corretores, pedras e relva no fundo, vento no capacete (∝ v²) e filtro de capacete (5,5 kHz) — tudo pelos sinais do `DriverFrame`; na perseguição a mistura é a de sempre. Afinação em `?tune` (grupos "câmara de bordo", "luz do cockpit", "exposição", "ambiente de bordo"); `?cockpitdebug` mostra os gráficos da câmara; para comparar: `?cockpitlight=off|ao|cs|n`, `?cockpitshadow=0|<m>`, `?exposure=fixed`. `kart-audio-test` cobre as camadas novas.

**Cockpit v3 — junção e pontos em aberto:** base comum 8c61e93 (sinais da física no `DriverFrame`, `DashData` preenchido pelo HUD, `DriverRig.eyePose`/`KartMesh.eyeWorld`, `src/render/kart/tuning.ts` com `?tune` e `?cockpitdebug`), os três agentes juntos em 39f6ca6 e `KartMesh.signals` (getter público só de leitura, usado pela câmara, pelo som e pelo pó) em ba39f52. Aprovado pelo utilizador ("parece melhor"); os ajustes ficam para depois de jogar. Em aberto: as mãos ficam mais perto das 10 e 2 do que das 9 e 3 (pelos pontos de pega do volante), os polegares apontam ao aro em vez de assentarem nos braços, os campos pequenos do painel quase não se leem a bordo, o custo da luz do cockpit e os fps reais não foram medidos, `setDirt` ainda não existe na malha do kart (o pó acumulado não aparece), a cabeça inclina até ~9° em curvas longas, as amplitudes da vibração e da estabilização foram afinadas em bancada.

### Fase 5 — som do 2 tempos

Um `KartSoundModel` puro (testado como o `audio-test`) mais a síntese: um ronco de 4–16 mil rpm com harmónicas de escape, a admissão, a embraiagem a patinar no arranque, o "corte" ao levantar o pé e os pneus slick por piso. A velocidade das rpm vem do estado do motor, não da velocidade do kart.

**Feito:** `src/audio/kartSoundModel.ts` (`KartSoundModel`, `KART_TYRE_PROFILES`), `src/audio/kartVoice.ts` (a síntese do 2 tempos), `src/audio/carSound.ts` (`createSoundModel` escolhe o modelo pela voz da disciplina, `AudioScale.voice`: `electric` no RC, `twoStroke` no kart) e `npm run kart-audio-test` (no CI). O RC fica exatamente como estava: o mesmo modelo e a mesma síntese, e o `audio-test` e o `rc-golden-test` passam sem mudanças. Com `?audiodebug`, `rcAudio.renderOffline(estados, dt, escala)` renderiza uma sequência num OfflineAudioContext (para ouvir uma volta fora do jogo).

Como soa:
- **explosões** a rpm/60 (um 2 tempos dispara a cada volta): ~42 Hz ao ralenti (2500 rpm), ~110 Hz com a embraiagem a patinar, ~230 Hz às 14 mil, 267 Hz no corte. Um oscilador com uma onda de impulso (64 harmónicas a cair devagar) passa por um filtro do escape que abre com a carga e as rpm, mais uma ressonância grave do silenciador (~420 Hz);
- **"entrar no escape"** entre as 10,5 e as 12,8 mil rpm: o mesmo sinal saturado, com uma ressonância a ~2,4 kHz e um passa-baixo a 5,2 kHz (áspero mas não estridente às 16 mil); fica ~4 dB mais alto do que fora da banda;
- **admissão** e **ruído do escape**: ruído filtrado pulsado pelas próprias explosões (a admissão segue as rpm, 260 Hz + 6 × explosões);
- **irregularidade** de ciclo para ciclo (ruído grave na afinação) e **falhas alternadas** (uma quadrada a metade da frequência): fortes ao ralenti e a levantar o pé, quase nenhumas a fundo;
- **levantar o pé**: o motor "quatro-tempeia", fica mais baixo e escuro, e estala no escape logo a seguir (~13 estalidos/s, que se espaçam em ~1 s); as rpm caem com o travão-motor da física;
- **embraiagem**: o motor sobe à frente do eixo enquanto ela patina (sai de `Kart.clutchLocked` e das rpm contra as do eixo), com um atrito leve; ao agarrar, o som passa a seguir o eixo;
- **corte de ignição** a fundo nas `maxRpm`: o motor todo cortado por uma quadrada de ~20 Hz irregular;
- **slicks**: os mesmos sintetizadores de pneus do RC com perfis do kart (chiar no asfalto a ~1350 Hz só a deslizar, e não com a roda no ar; relva abafada; gravilha a estalar; corretores a trepidar a velocidade / 1 m); a parede de pneus soa a um baque grave de borracha (`(v − 0,5)/6`).

Níveis medidos no `master` (AnalyserNode no browser, nível "Médio"): kart ao ralenti −36,5 dB RMS, a fundo −29,9 dB (−25 dB no escape, numa volta), a levantar −35 dB; o RC na mesma medida dá −28,7 dB a fundo. A física de hoje deixa a embraiagem a patinar ~3,6 s no arranque (agarra às ~6700 rpm, a ~50 km/h): o som mostra-o tal como está; se a embraiagem for afinada, o som acompanha sozinho.

### Fase 6 — integração

- seletor RC / Kart no menu principal, guardado em `rc.discipline`;
- pistas, contrarrelógio e competição filtrados pela disciplina;
  - **já feito (2026-12-30):** o kart entra no contrarrelógio e na competição — as pistas de kart vêm no grupo "Kart 125" (já sem "protótipo") e a configuração da competição tem um seletor **Veículo** (Carro RC / Kart 125) que filtra as pistas de todas as mangas (uma competição corre-se toda com o mesmo veículo; `src/ui/setup.ts`, `TrackOption.kart`).
- editor com os limites do kart, modelos de kart e a ferramenta de escapatórias;
- `CustomTrackFile` com `discipline`;
- os testes do kart no CI e a atualização da memória e do README.

### Paralelização (como no teu fluxo de agentes)

As fases 1 e 2 são sequenciais e feitas diretamente: são o contrato. Depois de a fase 2 estar aprovada, a 3 (pista), a 4 (malha e câmaras) e a 5 (som) podem correr em paralelo, cada uma numa worktree com os seus ficheiros. Antes disso faz-se o commit de uma base comum (o `kart.ts` com os parâmetros finais e as interfaces). A fase 6 vem no fim.

## 4. Decisões para ti

- **D1 — Bordas da pista.** (a) **asfalto + corretor largo na borda + escapatória de relva/gravilha + parede de pneus afastada** (recomendado: é assim um kartódromo, e sair da pista custa tempo pelo grip, não por bater); ou (b) a barreira encostada à borda, como no RC (mais simples, mas pouco real).
- **D2 — Limites de pista.** Com (a): anular a volta com as 4 rodas fora do asfalto? Recomendo **não na v1** (a relva já penaliza), e ver depois.
- **D3 — Comandos.** Fica só o teclado, como no RC? Um kart é muito sensível na direção, e um comando analógico (gamepad) ajuda muito. Recomendo afinar para o teclado (é a referência) e acrescentar o gamepad como extra mais tarde.
- **D4 — Pista de teste.** Ok fazer primeiro uma pista de teste genérica e só depois a pista a sério com o teu briefing?
- **D5 — Ponte e túnel no kart.** Recomendo **não na v1** (exige uma ponte à escala real e uma câmara de túnel nova). A validação do kart recusa cruzamentos até lá.

## Luz fotorrealista

**Luz fotorrealista — sol, céu, IBL e exposição — Feito:**

*Levantamento (o que estava fisicamente errado).* (1) Intensidades à mão sem unidades comuns: sol 2,6 (`#fff1dc`), `HemisphereLight` 0,45, `environmentIntensity` 0,75 e o mesmo 0,75 nos reflexos do carro, céu de Preetham com um ganho de 0,47 colado no shader — o sol, o céu e o IBL não batiam uns com os outros. (2) A luz ambiente contava duas vezes (IBL do céu + `HemisphereLight` por cima): era isso que deixava as sombras claras e azuladas, e o asfalto ao sol puxava para o azul. (3) O céu de Preetham tem uma curva própria (`Lin^1,5`, um "gama" escondido) e o chão do mapa de ambiente era uma cor fixa (`#2c3a22`) sem relação com o sol. (4) O nevoeiro do three era linear (70→480 m), de cor única (`#c4d3df`) e misturava-se **depois** do tone mapping e da conversão para sRGB quando se desenha direto no ecrã (Baixo/Médio) mas em linear com o pipeline (Alto): a neblina mudava com o nível de gráficos. (5) ACES do three com exposição 0,85/0,6: satura, desvia os tons (vermelhos para laranja, céu para ciano) e esmaga os pretos. (6) Adaptação do olho só no kart. O espaço de cor das texturas estava certo (canvas de albedo em sRGB, mapas de dados em linear, cores por vértice convertidas pelo `THREE.Color`, `outputColorSpace` sRGB uma só vez, render targets em linear meia precisão): não foi preciso mudar nenhuma.

*O que mudou.* Tudo sai de uma só atmosfera física (`src/render/light/atmosphere.ts`, sem three, testável em node): Rayleigh + Mie + ozono com os coeficientes de Bruneton/Hillaire, numa atmosfera esférica. **Unidades**: luminância (cd/m²) e iluminância (lx) × 1/(1,2·2^15), isto é EV100 = 15 (regra do sunny 16) põe o branco de saturação em 1 — o sol a 48° dá 2,7 (bate com o 2,6 de antes), o renderer trabalha perto de 1 e a meia precisão chega. **Sol**: a direção de série (`SUN_DIR`, ~48°, SO ≈ 15h hora solar no fim de julho a 38,6° N) não mudou; `?sun=HH:MM[&lat=&day=]` muda-a no arranque pela posição solar (`light/solar.ts`, convenção −z norte, −x este). Cor e iluminância pela transmitância espectral (31 comprimentos de onda × espectro solar × funções CIE 1931 → sRGB linear): 106,6 klx e 5100 K de feixe direto a 48° (3900 K a 10°, 4550 K a 20°); com o céu, a luz global num plano horizontal fica a ~5550 K. **Céu**: tabela de radiância 48×64 (azimute relativo ao sol × elevação, mais fina no horizonte) calculada no CPU por dispersão simples + uma aproximação isotrópica da múltipla, chão lambertiano por baixo; o Mie guarda-se sem a fase (o shader aplica Cornette-Shanks: halo do sol nítido); zénite ~2300 cd/m², céu 11,9 klx (12 % de difusa); as nuvens do Sky.js continuam, iluminadas pelo mesmo sol e o mesmo zénite (`sky.ts` troca 4 linhas do shader do three r188 e avisa se não as encontrar). **Neblina** (`light/aerial.ts`): perspetiva aérea física em todos os materiais (pedaços `fog_*` do three; aplicada no `opaque_fragment`, ainda em HDR linear, antes do tone mapping, igual em todos os níveis): T = exp(−(β_R+β_M)·d) com d a distância real, Rayleigh RGB (os longes azulam), neblina pela visibilidade (Koschmieder, 14 km), luz dispersa = sol com as fases de Rayleigh e de Mie (mais clara e quente do lado do sol) + céu e chão isotrópicos. `?fog=classic` volta ao nevoeiro antigo. **IBL + GI**: PMREM (HDR, meia precisão) do mesmo céu, cujo hemisfério de baixo é o chão da tabela (albedo médio × (sol + céu)/π com perspetiva aérea) — é o ressalto de luz (aproximação de iluminação global) que chega às faces viradas para baixo; refaz-se só quando o céu muda; `environmentIntensity` = 1 e os reflexos do carro também (`ENV_INTENSITY`); sem `HemisphereLight`: na sombra fica só o céu e o ressalto. O AO (agente B) deve multiplicar só a luz indireta (`reflectedLight.indirectDiffuse/indirectSpecular`, como o `aomap_fragment` do three), nunca o sol. **Câmara**: EV100 15 + compensação +1,15 EV, balanço de brancos "luz do dia" para a luz global (90 %, dobrado nas cores do sol, do céu, do IBL e da neblina: o branco ao sol fica neutro, a sombra azulada como numa foto); tone mapping AgX com um look suave (contraste 1,1, saturação 1,2 no espaço do AgX; `light/toneMapping.ts`, é o `CustomToneMapping` do three, por isso vale no render direto e no OutputPass; `?tonemap=aces|agx|neutral` para comparar); sem bloom. **Adaptação do olho** agora no RC e no kart (Alto, com o pipeline): parcial e física — fator = (0,095 / luminância média)^0,6, janela −0,4…+0,6 EV, abre em 1,8 s e fecha em 0,8 s; ao sol o fator fica ~1 (lum. média medida 0,09–0,10 nas pistas), no cockpit ~×1,13. **`?lightdebug`**: luminância em falsa cor (EV contra o cinzento de 18 %, riscas em cada EV) e uma caixa com a exposição base, a luminância média, o EV100 da cena (14,6–15,0 nas pistas ao sol) e o fator da adaptação (força o pipeline).

*Afinação* (`?tune`): "luz · sol" (intensidade × física), "luz · céu" (turbidez 2,5, ozono, halo Mie g 0,8, dispersão múltipla 1,2, visibilidade 14 km, albedo do chão 0,1, luz do sol nas nuvens), "luz · IBL" (intensidade × física), "luz · exposição" (EV100, compensação, balanço de brancos e os parâmetros da adaptação). Mexer no céu refaz a tabela e o PMREM (~40 ms) passado 0,25 s; a exposição e a neblina mudam em cada frame. O look do tone mapping e a cor/direção do sol dentro da neblina ficam em constantes do shader (o three não tem uniforms globais).

*Custo.* Arranque: tabela do céu ~35 ms no CPU + um PMREM (já havia um). Por frame em Baixo/Médio: nenhum passe novo; o céu passa de ~60 instruções de Preetham a duas leituras de textura; a neblina são umas 20 operações por píxel nos materiais. Em Alto, a adaptação no RC acrescenta os mesmos 5 passes minúsculos (64² → 1²) que o kart já tinha. Física intacta (`rc-golden-test` bit a bit).

*Em aberto.* O pó volumétrico (`fx/dustVolumetric.ts`) e a luz do cockpit (`post/cockpitLight.ts`) têm as cores do sol/céu antigas escritas à mão (ficam perto, mas não seguem `?sun=`); a neblina não tem sombra (o ar à sombra das árvores brilha como ao sol); o chão do PMREM é uniforme (sem distinguir pista, relva e terra); a adaptação só existe com o pipeline (Alto).

**Luz fotorrealista — materiais e reflexos — Feito:** *Auditoria* (valores lineares): borrachas e plásticos pretos abaixo do físico (pneus do kart com albedo ~0,01 por a textura sRGB levar valores lineares, pneus e paredes de pneus a ~0,007–0,011, nylon e cabos a 0,006–0,01; o real é 0,03–0,05); brancos acima (jantes RC 0,86, giz 0,85, xadrez da meta 0,86, corretores 0,83; tinta branca ~0,75); cores do jogador sem limite (#ff0000 → albedo 1 no vermelho); metalicidades a meio em peças que são metal ou não-metal (alumínio 0,85–0,95, mola pintada 0,45, carbono 0,15, bateria 0,05, capacete 0,05, treliças e guardas pintadas 0,6–0,7, anodizado preto 0,7 com F0 0,01 — um "espelho preto"); F0 de metais irreal (crómio #e9ebee, quando é ~#c4c6c8); a pintura do RC com metalness 0,5 em toda a base; a viseira a fingir o Fresnel com metal 0,85 + verniz + alfa à mão (um espelho); luzes de partida apagadas com emissivo; o interior do túnel com emissivo (sombras artificialmente claras); `envMapIntensity` à mão em sítios onde não faz nada (sem envMap próprio o three.js usa sempre o `scene.environmentIntensity`: folhagem 0,6, túnel 0,25) e a constante 0,75 da sonda copiada do ambiente (hoje o ambiente é físico, intensidade 1: a sonda segue-o); a sonda dos reflexos ligada em todos os níveis e aplicada também aos fantasmas (que refletiam o que está à volta do jogador). *Regras e correções* (`src/render/light/materialPhys.ts`, partilhado por todos os shaders): dielétricos com albedo entre ~0,025 e 0,8 (`physDiel`/`physPaint`, sem mudar o tom), metais com metalness 1 e a cor = F0 entre o de um óxido (0,045) e 0,95 (`physMetal`), rugosidade nunca abaixo de 0,06 nos metais. **Pintura**: RC = verniz 1 (rugosidade 0,045) sobre base dielétrica 0,4 com flocos de alumínio (metal 1, F0 tingido pelo pigmento, cobertura ~15 %; de longe metalness 0,2 = a média); capacete = base 0,4 + verniz 0,05 (normal e rugosidade do mapa); carenagem PE 0,38; fato e capacete passam pelo limite do albedo. **Metal** (peças RC e o uber-material do kart, que continua com as 17 camadas e uma chamada por grupo: cada camada ganhou uma classe — metal / dielétrico / tinta metalizada ≤ 0,5 — e a metalicidade do `Look` só decide, nas camadas de metal, entre metal e não-metal): alumínio #d6d8db, crómio #c4c6c8 a 0,08, aço #a9adb1, anodizados como metal tingido, mola e treliças como tinta, guardas da ponte zinco (metal 1, 0,5). A anisotropia (`MeshPhysicalMaterial.anisotropy`) ficou de fora: as peças escovadas estão dentro do uber-material (MeshStandard) e passá-lo a físico com anisotropia pesaria em todos os fragmentos da mecânica. **Borracha e carbono**: pneus 0,035 (textura do kart reescrita em linear → sRGB), carbono dielétrico com verniz 1 a 0,14. **Viseira**: policarbonato (ior 1,58, F0 0,05) ou iridium (F0 ~0,32 tingido e dessaturado) como lâmina fina sem passagem extra: o shader devolve só a luz refletida e, no alfa, 1 − T·(1 − F)² (Schlick); com a mistura (1, 1 − α) o fundo fica escurecido pela transmissão (fumado 22 %, espelhado 14 %) e o reflexo soma-se sem ser atenuado — de frente vê-se para dentro, de lado quase só o reflexo, nunca um espelho; pó, manchas e riscos do pano sobem a rugosidade aqui e ali. O vidro do painel já era coerente (vidro antirreflexo, F0 ~0,014, antiencandeamento 0,16) e ficou. **Pista**: asfalto com microrrugosidade pelo grão fino (±0,1) e variação do albedo afinável, rugosidade mínima 0,3; tinta das linhas 0,5 e corretores 0,42 (mais brilhantes do que o asfalto), brancos ~0,72–0,74; paredes de pneus 0,035 / 0,85; treliças, postes e caixa das luzes em aço pintado; lentes das luzes apagadas sem emissivo; túnel sem emissivo e com visibilidade do céu de 30 % no material. A vegetação mantém a translucidez. **Sonda** (render/reflections.ts + `light/probe.ts`): a câmara cúbica que já existia (256², 2 faces por frame, PMREM no fim de cada ciclo de 3 frames, capturada de um ponto um pouco à frente do carro, sem o próprio carro, o pó e a relva rasteira) passa a existir só no nível **Alto** (Médio e Baixo: ambiente global; `?reflections=` continua a forçar), serve o carro/kart do jogador, o piloto, o capacete, a viseira e o vidro do painel, e já não os fantasmas; a intensidade segue o `scene.environmentIntensity` (a captura é radiância HDR da cena; × 1 afinável). Custo medido com `?stats` (Chrome com GPU, Palmela, 1280×720): +1,0 ms de GPU por frame, +93 chamadas por frame (386 por ciclo, com o PMREM) e +4,4 M triângulos por frame; CPU ~1,2–1,7 ms por ciclo. **Afinação** (`?tune`): grupos "materiais · pintura", "materiais · metal", "materiais · viseira", "materiais · pista" e "reflexos · sonda" (intensidade, faces por frame, pausa entre ciclos); os uniformes leem os deslizadores diretamente e as propriedades do three.js atualizam-se por frame só com `?tune`. **Depuração**: `?matdebug=albedo|roughness|metal` troca o fim do shader de todos os materiais PBR (depois das camadas, flocos e piso) pelo valor que entra na iluminação. *Por fazer / fora do meu âmbito*: os edifícios, tendas e bancadas do recinto estão em `environment.ts` (do agente da luz/céu) — o tipo "metal" lá tem metalness 0,75 (deve ser 0 para chapa pintada ou 1 para galvanizado) e não há janelas de vidro para refletirem o céu; as cores de `physics/surfaces.ts` (asfalto 0,072, relva 0,22, terra 0,21) já estão dentro dos intervalos e não mexi.

**Luz fotorrealista — sombras, AO, contacto e SSR — Feito:** *Auditoria.* Sombras do sol (`fx/sunShadows.ts`, `csmCascades.ts`, `csmShader.ts`): mapa do carro 2048² sobre 22 m (RC) / 50 m (kart), que no Médio/Alto é a cascata 0 e se aperta a 5 m à volta do cockpit na câmara de bordo, mais duas cascatas que seguem a câmara (perto ~33 m, longe 180/300 m) escolhidas por fragmento com mistura nas bordas; enquadramento estável (esfera de raio fixo em degraus de 9 %, centro agarrado à grelha de texels: não tremia); mas PCF de raio fixo (2,5 / 1,6 / 1,2 texels, a mesma penumbra para um pneu e para uma copa a 10 m) e desvios grandes (1,4 texels na normal ≈ 1,5 cm no RC: o chão debaixo do chassis ficava às claras e o carro "flutuava"); Baixo só com o mapa do carro. AO e sombras de contacto só existiam na câmara de bordo do kart (`post/cockpitLight.ts`, < 2,2 m, pela profundidade, a multiplicar a cor final — também a luz direta); o resto da cena não tinha oclusão nenhuma (o carro e o kart pousavam no chão sem escurecer, barreiras e pneus sem "pé"). Reflexos: só a sonda cúbica do carro (`render/reflections.ts`, do agente C); nada no ecrã. O renderer é forward sem G-buffer; o pipeline (`post/pipeline.ts`) desenha a cena num alvo HDR com MSAA e profundidade só quando há efeitos de ecrã (Alto).

*Sombras.* Penumbra física (PCSS) em todas as cascatas, Médio e Alto: como o mapa do three é de comparação (`sampler2DShadow`), a procura dos obstáculos faz-se com comparações a três limiares (0, 0,6 e 4 m à frente do recetor) num disco do tamanho da penumbra do obstáculo mais longe (20 m); a fração tapada a cada limiar dá a distância média do obstáculo e a largura do filtro = distância × diâmetro angular do sol (0,53°), nunca menos de 1,1 texels. Pneus, chassis e mãos ficam nítidos, copas e edifícios ganham penumbras de 5–15 cm. Desvio pelo plano do recetor (derivadas das coordenadas de sombra, declive limitado a 72°), o que deixou baixar os desvios para 1,0 texel em profundidade e 0,9 na normal, proporcionais ao texel em todas as cascatas (o carro e o kart assentam na sombra). Alto: mapa do carro a 4096² (kart ~1,2 cm/texel), cascatas 2048/2048; Médio: 2048/2048/1024 (a perto subiu de 1536); Baixo igual. Amostras: Alto 8 de procura + 12 de filtro, Médio 6 + 8; 8 comparações quando está tudo ao sol (a maior parte do ecrã sai aí). Os dados de cada cascata chegam ao shader por **uniforms globais** (`light/shadowUniforms.ts`): um `Float32Array` e uma textura cujo `clone()` devolve a própria, metidos em `ShaderLib.*.uniforms`, passam por referência para todos os materiais sem `onBeforeCompile`.

*AO (Alto).* `light/aoPass.ts` + `aoShaders.ts`: antes do render principal, uma pré-passagem à meia resolução (normais de vista + profundidade, só o opaco — partículas, transparentes, recortes com alphaTest e o céu ficam de fora), GTAO (XeGTAO: 3 fatias × 4 passos × 2 lados, raio 0,22 m no RC × escala da disciplina, ≤ 40 px) e desruído bilateral 4×4 → RGBA16F (AO, contacto, profundidade). Nos materiais (`light/aoHook.ts`, instalado nos `ShaderChunk`, sem mexer em nenhum material) a textura é lida com upsampling bilateral pela profundidade e escurece **só a luz indireta**: `indirectDiffuse` com o multi-bounce do three e `indirectSpecular` com a oclusão especular, no sítio do `aomap_fragment`. Força 1 (o GTAO é a fração do céu visível, não um escurecimento artístico). A luz do cockpit continua (detalhe de 5 cm à resolução inteira), com o AO e o contacto a × 0,4 quando o AO geral está ligado; o brilho da viseira segue agora a cor e a intensidade do sol da LightRig.

*Contacto (Alto).* No mesmo passe: 12 passos para o sol na profundidade do ecrã (5 cm no RC, ~11 cm no kart; espessura 2,5 / 5,7 cm), mais leve com a distância ao ponto, até 5 m (RC) / 11 m (kart) da câmara. Multiplica só o sol, junto com a sombra das cascatas (`LB_CONTACT` no `csmShader`): pneus no asfalto, mãos no volante, suspensões, corretores.

*SSR (Alto).* `light/ssrHook.ts`: no próprio material, no sítio do reflexo do mapa de ambiente (`lights_fragment_maps`), para o reflexo base e para o verniz: 16 passos + 4 de refinamento na profundidade da pré-passagem, cor do frame anterior (HDR linear, meia resolução com mipmaps, reprojetada), mip pelo cone GGX da rugosidade, corte a partir da rugosidade 0,4 (asfalto, terra e relva nunca ficam molhados nem espelhados), margens do ecrã e raios para a câmara a cair para a sonda/IBL. O Fresnel e a energia são os do three (split-sum) — o reflexo varia com o ângulo, a rugosidade e o que está à volta. Na prática aparece em ângulos rasantes (fundo e flancos do kart, escape, pintura do RC, viseira), que é onde o ecrã tem a informação.

*Afinação* (`?tune`): "luz · sombras" (penumbra física 0/1, diâmetro do sol, obstáculo mais longe, desvio, desvio na normal, raio mínimo), "luz · AO" (força, raio, raio máx. em px, oclusão especular), "luz · contacto" (força, comprimento, espessura, alcance), "luz · SSR" (força, alcance, espessura, rugosidade de corte, mip pela rugosidade, margem); "luz do cockpit" ganhou "AO/contacto com AO geral". *Depuração*: `?lightbuf=shadow` (visibilidade do sol), `cascades` (cascatas a cores × sombra), `ao`, `contact`, `ssr` (contribuição do ecrã; azul = cai para a sonda). Um material que não deva levar AO/contacto do ecrã pode definir `LB_NO_AO` (ex. o túnel, se o seu 30 % de céu cozido escurecer demais com o GTAO); `LB_NO_SSR` tira-lhe o SSR. Níveis novos em `fx/settings.ts`: `softShadows` (Médio e Alto), `ssao`, `contactShadows`, `ssr` (Alto); `?fx=-ssao,-ssr,...` desliga à parte.

*Custo* (Chrome headless com a GPU, Apple M4 Pro, 1280×720, `?stats` mainMs = render principal com a GPU sincronizada): Baixo sem mudanças (RC 4,8 ms); Médio com a penumbra física +0,1 ms (RC 6,6 contra 6,5 ms sem ela; kart 8,2 contra 8,3, dentro do ruído); Alto com tudo +0,4 ms no RC (4,6 contra 4,2 ms sem sombras suaves/AO/contacto/SSR) e dentro do ruído no kart (8,3 contra 8,6 ms: a sonda dos reflexos, que renova 2 faces por frame, varia mais do que isto). Cada efeito sozinho fica abaixo de 0,3 ms nesta GPU; numa GPU integrada fraca conta-se ~3–5× (a pré-passagem e o GTAO são fixos à meia resolução). A pré-passagem acrescenta ~35 chamadas no RC e ~75 no kart (o opaco). Física intacta (`rc-golden-test` bit a bit).

*Em aberto.* Sem TAA, o ruído das penumbras largas (copas) e do contacto fica preso ao ecrã quando a câmara anda (suave com 12 amostras + filtro bilinear); o SSR só vê o opaco (os transparentes e as folhas com alphaTest não se refletem) e usa a cor do frame anterior (um frame de atraso nos reflexos de objetos rápidos); a pré-passagem ignora deformações de vértice próprias de materiais (não há nenhuma no opaco hoje); o túnel tem 30 % de céu cozido no material e o GTAO soma-lhe a oclusão dos cantos (se escurecer demais, `LB_NO_AO` no material do túnel).

## Ambiente realista (pista "usada", recinto vivo)

Pedido de 2026-12-30: transformar o recinto num kartódromo real e muito usado. Karting primeiro, depois uma versão à escala nas pistas RC de asfalto.

Decisões: corretores com um salto físico **muito ligeiro**; declives na própria pista só onde o traçado o indicar; terreno ondulado fora das barreiras só visual.

| Fase | Conteúdo | Estado |
|---|---|---|
| A | Vento partilhado (`render/wind.ts`): rajadas que atravessam o recinto, balanço das árvores e da relva, pó levado pelo vento. Bandeiras em tecido animado (`render/flags.ts`): pena, mastros (kart) e manga de vento (kart) | feito |
| A2 | Texturas sem repetição (`fx/noTile.ts`, efeito `noTile`, Alto e Médio): cada zona de ~10 m lê os mosaicos do detalhe e do relevo com outro desvio, misturados com a variância corrigida pela média de cada canal; manchas de tom e rugosidade de ~45 m e ~13 m no piso e na relva. `?fx=-noTile` para comparar | feito |
| B | Desgaste do asfalto (`render/trackWear.ts`): perfil de travagem/curva/saída larga a partir do perfil de velocidade; no mapa do piso, mais borracha nas travagens e curvas, pó junto às bermas e terra arrastada nas saídas largas; marcas históricas fixas (bloqueios das rodas de trás nas travagens, arcos de deslize nas curvas). No shader (efeito `trackWear`, Alto e Médio): remendos alinhados com a pista com junta de betume e fissuras seladas sinuosas. Falta: desgaste da tinta das linhas | feito |
| C | Corretores v2: perfil comum à física e à malha (`track/kerbProfile.ts`: rampa curta, topo quase plano, 2,2 cm no kart e 4 mm no RC, rampas nas pontas); salto físico ligeiro (`physics/kerbRide.ts`: chassis em molas rígidas, só empurrado para cima, choque de 0,08 da subida, roda descarregada agarra até 60%), testado em `npm run kerb-test`. Malha com riscas no shader e, com `trackWear`, lascas de tinta, borracha e sujidade; a linha branca do asfalto passa a ser desenhada e gasta no shader | feito |
| D | Relva densa perto da câmara (`render/grassField.ts`, efeito `grassField`, Alto e Médio): dois anéis de tufos instanciados presos a uma grelha do mundo, calculados no vertex shader; mapa do recinto com densidade (0 na pista, pavimentos, caminhos, boxes) e relva por cortar (barreiras, vedação, árvores, pneus, postes, paredes); cor de cada tufo tirada do chão cozido (assenta sem costura), vento nas lâminas. Corrigido: corretores do lado direito escuros (triângulos virados para baixo) | feito |
| E | Paredes de pneus pneu a pneu (`render/tyreBarrier.ts`, efeito `tyreWall`): pneus deitados três a três, instanciados, colunas pintadas, sombra por um tubo invisível; tela de borracha aparafusada por fora das curvas rápidas (pela velocidade de corrida). Postos de comissários numerados nas curvas mais fechadas e placas 75/50/25 m antes das três travagens mais fortes (`planTrackside` em layout.ts). Falta: barreiras de plástico, detalhe dos edifícios | feito (parcial) |
| F | Terreno ondulado (`render/terrain.ts`, efeito `terrain`, kart): montes baixos (~1 m) no recinto e colinas (até ~8 m) entre a vedação e o anel de colinas; plano no corredor da pista (até 7 m por fora das paredes), paddock, edifícios, tendas, vinhas, central solar e linha da vedação, com transições de ~8 m; as estradas lá fora acompanham o terreno. Chão em grelha mais fina, árvores, pedras, pneus e relva assentes no terreno. Declives no traçado: nenhuma pista atual os indica (o campo `elevation` já os suporta) | feito |

Vento: `?wind=0` desliga; `?wind=<m/s>` muda a velocidade média (4 m/s por omissão).

## Kartódromo do Oeste (KIRO, Bombarral) — relevo real

Briefing (tu): "recriar o kartódromo do Oeste (KIRO) no Bombarral… decide tu pelo satélite e com relevo real".

**Feito:** a pista `kart-kiro` ("Kartódromo do Oeste (KIRO)", `src/track/defs/kartKiro.ts`, gerada por script a partir de dados abertos).

- **Traçado.** No OSM, a rede de vias `highway=raceway` do KIRO tem 380 voltas possíveis. A escolhida é a configuração grande de ~1100 m (OSM 1104 m). Os regulamentos FMP/FPAK dão 1094–1107 m, no sentido dos ponteiros do relógio, sem a via das boxes. O eixo é um `cantos()` de 40 vértices ajustado ao OSM: desvio médio 0,17 m, máximo 2,3 m. A volta dá 1099 m. A meta fica no fim sul da grelha pintada na reta nascente, junto às boxes (vista na imagem de satélite).
- **Relevo real.** As alturas vêm do EU-DEM 25 m (OpenTopoData), numa grelha de 49×49 pontos de 15 em 15 m (`venue.relief`).
  - A pista usa 6 chaves de `elevation`: 10 m de desnível e rampas até 9,9 %. O erro em relação ao DEM é de 1,5 m no máximo e 0,46 m em média.
  - O chão (`terrain.ts`, `reliefBase`) parte do DEM. Junto à pista funde-se com a altura do asfalto, 4 cm abaixo, para a grelha de 4 m do chão não furar o asfalto nas curvas em rampa.
  - Edifícios, pisos e tendas ficam em plataformas niveladas. O que o ambiente constrói plano (edifícios, vinha, vedação, bandeiras, palanque…) sobe ao relevo com `liftToTerrain`.
- **Recinto.**
  - Edifícios das boxes, edifício principal, edifício redondo e armazéns desenhados sobre a imagem de satélite. As casas vêm do OSM.
  - Do OSM vêm também os parques e a pista pequena, os caminhos e estradas, e os campos: vinha, pomar (novo tipo `orchard`, filas de 4,5 m) e terra de cultivo.
  - As 1054 árvores são copas detetadas na imagem de satélite (`venue.trees` e `treesCover`).
- **Vento:** a altura da erva e das árvores para o balanço passou a contar a partir da base de cada objeto, e não de y = 0. Em encosta, os tufos subiam por cima do asfalto.
- **Partida em rampa:** na contagem, o declive não empurra o kart (o piloto segura-o).
- **Testes:** o `kart-test` faz a volta ao teclado também no KIRO (mediana 1:07,4, sem toques). `check-track` dá a pista válida, com um aviso aceite: a reta junto à meta tem 34 m, como no real.

**Palmela com relevo (2026-12-31).** O piloto conhece a pista e lembrava-se de um "ligeiro desnível", sobretudo a descer entre as curvas 16 e 17. Essas curvas são as do mapa numerado e correspondem a T17–T18 no `check-track`.
- **Dados:** EU-DEM 25 m, comparado com SRTM e ASTER; os três concordam na tendência.
- **Perfil:** 6 chaves de `elevation` e cerca de 5 m de desnível, com rampas até 2,6 %.
  - O ponto alto são as curvas 1–6.
  - Da 8 à 15 desce aos poucos.
  - A descida mais forte da segunda metade é da 16 para a 17.
  - Da 17 à 21 fica plano em baixo.
  - Sobe devagar pela reta da meta.
- **Gancho norte:** o modelo mostra ali um buraco de 4–5 m, que deve ser copas de árvores ou erro do modelo. Foi tirado do perfil e do chão em volta (`venue.relief`, suavizado 3×3).
- **Tempos:** a volta ao teclado no `kart-test` continua em 1:23,6.

**Palmela, relevo v2 (2026-12-31, 4af46d9).** O piloto diz que, dentro do kart, vê o troço 11–12 a partir do 8–9; no jogo parecia um desnível grande. Os dois troços correm paralelos a ~26 m e estavam a 1,6–1,8 m de altura um do outro: o EU-DEM exagera.
- **Perfil:** ~2,6 m no total, em vez de ~5 m. Da 1 à 16 é quase plano: todos os troços vizinhos ficam a ≤ 0,31 m.
- **Descida da 16 para a 17:** continua a principal, entre os 715 e os 815 m, com 2,9 % no máximo.
- **Chão do recinto:** `venue.relief` com metade da amplitude.
- **Tempos:** a volta ao teclado dá 1:24,4.

**Recinto do kart (2026-12-31, 1795a31).** Tudo está em `src/render/facility/`.
- **Materiais** (`materials.ts`): PBR gerados por código e repetíveis (reboco, chapa, bloco, tijolo, telha, betão, lona, vidro…), com desgaste no mundo: escorrências e sujidade junto ao chão.
- **Edifícios** (`buildings.ts`): gerados pelo `kind` do edifício (`boxes`, `office`, `control`, `tower`, `restaurant`, `pavilion`, `shed`, `canopy`, `house`). Os do Palmela e do KIRO estão etiquetados nos `defs`; sem etiqueta decide o `guessKind`.
- **Resto do recinto:**
  - bancada nova (`grandstand.ts`);
  - tendas das equipas (`tent.ts`);
  - adereços instanciados (`props.ts`): carros, carrinhas, reboques, postes, mobiliário; os pequenos deixam de se desenhar a mais de 140 m;
  - placas (`signs.ts`);
  - portões, onde as vias cruzam a vedação (`planGates`).
- **Pista de teste:** sem `venue`, o `planDefaultFacility` monta direção de prova, secretariado, bar, boxes, oficina, parque e acesso.

**Público e bancadas descobertas (2026-12-31, 716d1b8).**
- **Pessoas** (`crowd.ts`): articuladas e instanciadas.
  - A pose é feita no vertex shader. A cabeça segue o kart; quando ele passa perto e depressa, há palmas, acenos, braços no ar ou telemóvel. As sombras usam a mesma pose.
  - Roupa, pele, cabelo, boné e óculos variam por instância. Há crianças.
  - Dois níveis de pormenor por bancada: ~2 mil triângulos até 40 m, ~460 depois.
  - `updateCrowd` corre no `game.ts`. `?crowd=festa` força as reações.
- **Bancadas descobertas:** o `planOpenStands` põe até três bancadas de alumínio (`buildOpenStand`) do lado de fora das curvas mais fechadas, só onde cabem.
- **Custo:** ~4 ms por imagem junto à bancada principal (Chrome sem janela), dos quais 1,5 ms são sombras.
- **Em aberto:** caras e roupa sem textura; as reações seguem só o kart do jogador.

**Dois jogos: Karting e RC Racing (2026-12-31, e93c663, 099b817).** O jogo abre num ecrã de entrada onde se escolhe um dos dois; o Karting aparece primeiro e vem selecionado da primeira vez. Teclas: ←/→ e Enter, ou 1 (Karting) e 2 (RC).
- **Cada jogo tem o seu:** logótipo e cor (laranja no Karting, amarelo no RC), pistas, menus e competição gravada.
- **Código:** `src/game/gameKind.ts`. `gameKey()` dá as chaves de gravação: o RC fica com as `rc.…` antigas, o Karting usa `kart.…`. A competição que estava gravada passa sozinha para o jogo certo.
- **Só num dos jogos:** o editor existe só no RC; as opções da câmara de bordo só no Karting.
- **No menu:** o botão "Trocar de jogo" volta ao ecrã de entrada.
- **Ligações diretas** (`?track=`, `?game=`, `?editor`, `?autostart`, `?race`) saltam o ecrã de entrada.

**Menus só com o teclado (2026-12-31, 104085a)**, em `src/ui/keynav.ts`:
- **Setas:** o foco passa ao controlo mais próximo nessa direção, pelo que se vê no ecrã. Funciona no menu, na configuração e nos ecrãs da competição.
- **Separadores:** abrem-se ao chegar lá.
- **Listas fechadas:** ←/→ mudam a opção. Nas marcadas com `data-nocycle` (os gráficos, que recarregam) não mudam. As listas abrem-se com Enter ou Espaço; ↑/↓ já não as abrem.
- **Esc:** na configuração volta atrás; no menu continua a sessão em pausa ou, sem pausa, volta ao ecrã de entrada.
