# RC Racing

Jogo de corridas de carros telecomandados (RC) para o browser, com física realista.

**Jogar:** https://jpecko.github.io/rc-racing-game/

## Estado atual (v0.1)

- Contra-relógio com um carro, numa pista de exemplo em terra batida ("Quinta do Pó"):
  reta longa para um gancho, chicane, duplo ápice, "S" rápido, curva de raio decrescente
- Buggy 1/10 4WD com física própria:
  - pneus com Magic Formula de Pacejka simplificada e círculo de atrito combinado
  - transferência de carga longitudinal e lateral, filtrada como suspensão
  - tração 4WD repartida, travão, marcha-atrás tipo ESC, servo de direção com velocidade limitada
  - colisões com as barreiras por impulsos sequenciais em 8 pontos do chassis (o carro roda ao bater,
    perde velocidade a raspar, não treme encostado e nunca sai da pista)
- Sistema de pisos (terra batida, terra solta, alcatifa, asfalto, relva, corretores) com piso por roda:
  zonas ao longo da volta ou só numa faixa lateral, e corretores automáticos no interior das curvas;
  cada piso tem aspeto próprio (as zonas laterais também se veem) e o pó e as marcas seguem o piso de cada roda
- Volta lançada, 3 setores, delta em tempo real contra a melhor volta
- HUD: mini mapa ao lado do painel dos tempos e cronómetro grande ao centro, em cima (tempo, diferença e, na competição, posição na manga); mini mapa da
  pista com uma bolinha da cor de cada carro (o jogador e os fantasmas); na competição, torre de tempos
  (à esquerda, por baixo dos tempos) com a posição em tempo real e a diferença para cada adversário
- Carro fantasma da melhor volta (guardado no browser)
- Nome e cor do carro editáveis
- Quatro pistas com formatos e pisos diferentes:
  - Quinta do Pó (terra batida e terra solta): o retângulo clássico de clube, ~47 × 34 m
  - Circuito do Pavilhão (asfalto e alcatifa): em L, ~61 × 49 m; retas compridas a acabar em ganchos,
    "bus stop" e "S" em alcatifa no braço curto; palanque e boxes no cotovelo do L
  - Lameiro do Moinho (relva): em forma de rim, ~79 × 46 m; reta da meta de ~60 m, curvas largas e um
    só gancho, à esquerda, no entalhe do lado de baixo
  - Grand Slam (todos os pisos), descrita abaixo
- Traçados desenhados como dados: pontos de uma spline, ou um polígono de cantos arredondados (vértice
  e raio da curva, `cantos` em `src/track/defs/shapes.ts`)
- Grand Slam: pista grande (~394 m, mais do dobro da Quinta do Pó) com todos os pisos por secções e um
  cruzamento em dois níveis (figura de 8): a volta passa por cima de si própria numa ponte com rampas
  (declive máx ~12%) e, do outro lado, por baixo dela num túnel. Perfil de altura nos dados da pista
  (`elevation`), gravidade ao longo das rampas, carro/fantasmas/marcas/câmaras a seguir a altura; o carro
  fica sempre no seu nível (física, colisões e piso), nos dois sentidos; a câmara de perseguição desce
  dentro do túnel
- Pista nos dois sentidos: no sentido invertido a meta fica no mesmo sítio e a volta faz-se ao contrário
  (contra-relógio com melhor volta e fantasma próprios; na competição escolhe-se o sentido de cada manga,
  que também pode inverter a meio: depois de metade das voltas — a 1.ª metade fica com a volta a mais — o piloto dá
  meia-volta logo a seguir à meta, com o cronómetro a contar, e acaba no outro sentido)
- Modo **Competição** (vários pilotos à vez no mesmo teclado): escolhem-se 1–8 pilotos com nome e cor,
  voltas por manga (1–20), número de mangas (1–10) e a pista e o sentido de cada manga (uma competição pode
  passar por várias pistas; os fantasmas só servem na mesma pista e no mesmo sentido). Em cada manga cada piloto corre sozinho, com partida parada
  e contagem 3-2-1, e conta o tempo total das voltas. Pontuação à escolha: F1 (25-18-15-12-10-8-6-4,
  por omissão), MotoGP (25-20-16-13-11-10-9-8) ou RC (o 1.º recebe tantos pontos quantos os pilotos, cada
  lugar abaixo menos um); desistência 0. Mangas no Grand Slam valem pontos a dobrar (`pointsMultiplier` nos
  dados da pista). Ordem de saída a partir da 2.ª manga pela
  classificação geral: líder primeiro (por omissão), líder em último, sempre a mesma, ou sorteio em
  cada manga ("Sorteio (todas)"); a 1.ª manga também pode ser sorteada.
  Fantasmas dos adversários opcionais (todos, só o melhor tempo ou desligados). Resultados de cada manga,
  classificação geral e pódio final; a competição fica gravada no browser para continuar mais tarde
- Som sintetizado no browser (Web Audio, sem ficheiros): motor elétrico brushless com as rotações presas às
  rodas (silêncio parado; patinar sobe-as, bloquear a travar corta-as; o variador "canta" no arranque),
  pneus a rolar e a deslizar com o som de cada piso (gravilha na terra solta, chiar no asfalto, corretores a
  trepidar), toques e raspar nas barreiras, bips da contagem, das voltas, da melhor volta, da meta e da
  inversão; mais baixo e abafado com a câmara longe (palanque). Volume no menu (Som), N liga/desliga
- Câmaras: perseguição, palanque (como um piloto RC real) e vista de cima
- Cenário com árvores e pedras digitalizadas (Poly Haven, CC0 — ver [ASSETS.md](ASSETS.md)),
  instanciadas e com níveis de detalhe; se os modelos não carregarem, ficam as versões procedimentais
- Gráficos em três níveis (menu → Gráficos; mudar recarrega o jogo). Baixo = sem efeitos extra;
  Médio = relevo do piso (parallax occlusion mapping), luz através das folhas, sombras do sol em cascata
  (perto e longe), poças com ondulação e salpicos, pó volumétrico; Alto = tudo isso mais ar quente a tremer
  sobre o asfalto, raios de sol no ar e desfocagem de movimento (o carro fica nítido)

## Controlos

| Tecla | Ação |
| --- | --- |
| ↑ / W | Acelerar |
| ↓ / S / Espaço | Travar / marcha-atrás |
| ← → / A D | Virar |
| R | Repor o carro na pista (anula a volta) |
| C | Mudar de câmara |
| G | Ligar/desligar fantasma |
| M | Mostrar/esconder o mini mapa |
| N | Ligar/desligar o som |
| Esc / P | Pausa (na competição: continuar, desistir da manga ou sair para o menu) |
| Enter | Nos menus: correr / continuar |

## Desenvolvimento

```bash
npm install
npm run dev          # servidor local em http://localhost:5173
npm run build        # build de produção em dist/
npm run check-track  # valida a geometria das pistas e desenha o mapa (--track=<id> para uma só)
npm run sim-test     # testes de física sem gráficos
npm run bot-lap      # piloto automático (trajetória ideal + perfil de velocidade com travagens)
npm run collision-test # colisões com as barreiras (impactos, raspões, fuzz)
npm run slalom-test  # trocas rápidas de direção (estabilidade)
npm run brake-test   # travagem, trail braking e ESC
npm run handling-test # travar a curvar, curvas lentas/rápidas, slalom
npm run keyboard-lap # piloto de teclado: travar tem de ganhar a bater nos rails (--track=<id>, --lat=<m/s²>)
npm run barrier-touch-test # toques leves só abanam; embates fortes fazem rodar
npm run surface-test # pisos: aderência, travagem e velocidade em cada um (ordem e valores)
npm run crossing-test # ponte e túnel: o carro fica no seu nível, rampas, reposição, câmara no túnel
npm run audio-test   # som: motor preso às rodas, pneus por piso, corretores, barreiras
```

### Estrutura

```
src/
  physics/   car.ts (dinâmica do carro), surfaces.ts (pisos), collision.ts
  track/     track.ts (geometria, pisos, corretores), tracks.ts (pistas), defs/ (uma pista por ficheiro, shapes.ts),
             racingLine.ts (trajetória e perfil de velocidade), surfaceSampler.ts (piso por roda)
  render/    cena Three.js: pista, carro, pó, câmaras; bridge.ts (ponte e túnel); assets.ts (carregamento de glTF),
             fx/ (efeitos na cena e níveis de gráficos: settings.ts), post/ (efeitos de ecrã: pipeline.ts),
             vegetation.ts (árvores e pedras digitalizadas),
             car/ (buggy 1/10 detalhado gerado por código, pintura com verniz e flocos metálicos)
  game/      ciclo de jogo, cronometragem, fantasma, HUD, definições;
             competition.ts (mangas, pontos, classificação), run.ts (contrato tentativa ↔ menus)
  audio/     som em Web Audio: soundModel.ts (estado do carro → níveis, testável em Node), audio.ts (síntese)
  ui/        menus da competição: configuração, vez de cada piloto, resultados, pódio, pausa
scripts/     ferramentas de validação em Node; env-assets/ (pipeline dos modelos do cenário)
public/assets/env/  modelos do cenário otimizados (meshopt + WebP)
```

A física corre num passo fixo de 1/360 s, independente da taxa de frames.

Parâmetros de depuração no URL: `?autostart`, `?cam=stand|top`, `?view=…`, `?drive=…`, `?stats`,
`?reflections=off|low|high`; `?gfx=high|medium|low` e `?fx=none|all|-id,+id` (efeitos gráficos, ids em
`render/fx/settings.ts`), `?post=on` (pós-processamento sem efeitos), `?heatHaze=debug`, `?godrays=debug|mask`; `?track=<id>` escolhe a pista; `?at=<m>` põe o carro a essa distância da meta (ex.: na ponte); `?race=N` começa logo uma competição de 1 piloto com N voltas e 1 manga (`&rev` no sentido invertido, `&flip` com inversão a meio);
`?screen=setup|handover|heat|final|menu|pause` mostra esse ecrã da competição com dados de exemplo
(opcional `&players=N&heats=N`), para capturas de ecrã; `?audiodebug` deixa o som em `window.rcAudio`.

## Próximos passos

- Corrida com oponentes (IA)
- Editor de pistas com zonas de pisos diferentes
- Saltos (o relevo já existe: rampas e ponte)
