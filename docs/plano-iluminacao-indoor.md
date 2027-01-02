# Iluminação dos pavilhões — plano de implementação

Pedido do utilizador (2027-01-02): refazer a luz e as sombras das partes **interiores** dos
kartódromos, como espaço fechado, **só com luz artificial** (noite lá fora). A referência é o
GT7 e as filmagens de kartódromos indoor a sério. Prioridade: a câmara de bordo, com reflexos
das luminárias a passar no volante, no painel, nas luvas e na carenagem da frente.

Pistas abrangidas: `kart-indoor` (pavilhão inteiro, 172 × 98 m, 13 m de pé-direito) e o
pavilhão parcial do Montijo (`kart-montijo` e `kart-montijo-interior`, 8 m).

Estado: concluído, fases 1–8 (registo por fase no fim).

---

## 1. Como está hoje

- **Luz direta:** só o sol (`SunShadows`, com CSM e PCSS). Dentro, entra pelas 3 faixas de
  clarabóias. As luminárias são `MeshBasicMaterial` com cor ≈ 1,0: não iluminam nada e são
  pouco brilhantes para os reflexos.
- **Luz indireta:** `RoomEnvironment` (a sala genérica do three) × 0,08, igual em todo o
  pavilhão. É a luz "uniforme de armazém" que o pedido quer eliminar.
- **Exposição:** EV100 fixo de dia (15) + adaptação do olho numa janela estreita
  (−0,4…+0,6 EV). Não dá para os ~6 EV de diferença entre o sol e um pavilhão.
- **Reflexos:** sonda cúbica dinâmica no kart do jogador (só no Alto) + SSR. Fora disso, o
  ambiente global.
- **Montijo:** `setIndoorMix(f)` troca o IBL do céu pelo da sala conforme a câmara entra.

## 2. Números de referência

| Grandeza | Valor alvo | De onde vem |
|---|---|---|
| Iluminância média na pista | 500 lx (afinável 300–750) | EN 12193: treino/competição indoor |
| Uniformidade Emin/Emed | ≥ 0,5 na pista, menos nas zonas de boxes e nos cantos | EN 12193, classe II |
| Temperatura de cor | LED 4000–5000 K (indoor), fluorescente 5000–6500 K (Montijo, época do mapa) | fichas técnicas |
| Luminância das luminárias | LED high-bay ~30–60 kcd/m², tubo fluorescente ~10 kcd/m² | fichas técnicas |
| Refletância | betão/asfalto 0,12–0,2, painel sandwich branco 0,7, chapa do teto 0,5, bloco escuro 0,1 | tabelas CIE |
| EV100 de uma câmara indoor | ≈ 8–9 | 500 lx, K = 12,5 |

Tudo fica nas unidades físicas da cena (as do sol: `UNIT`, `EV_BASE`), para o Montijo
passar do dia para o pavilhão sem truques.

## 3. Arquitetura escolhida

O three só tem iluminação *forward*: cada luz a mais entra no shader de todos os materiais.
Com 100–200 luminárias, luzes normais do three ficavam impossíveis. Por isso:

1. **Grelha de luminárias no shader (luz direta).** As luminárias são dados: uma
   `DataTexture` (posição, tamanho, direção, fluxo, cor, tipo) e uma grelha 2D no chão
   (célula → até 8 luminárias). Cada fragmento lê só as luminárias da sua célula, como num
   *clustered forward*. É um gancho no `ShaderChunk`, como o AO e o CSM, sem mexer em
   materiais.
   - Difusa: atenuação pelo inverso do quadrado (com janela) e distribuição da luminária
     (cos^n: high-bay de feixe largo, refletor estreito, tubo lambertiano).
   - Especular: "ponto representativo" (Karis) de luzes retangulares e de tubos. É isto que
     dá os brilhos a correr na carenagem, no capacete e no volante, também no Médio.
2. **Uma luz de sombra por cima (sombras dinâmicas).** É uma `DirectionalLight` vertical
   que não ilumina nada (intensidade 0, como as cascatas): só tem mapa de sombras, à volta do
   kart e numa cascata média. A grelha de luminárias multiplica pela visibilidade dela.
   - Usa a penumbra física (PCSS) do CSM com um "disco" largo (~25–35°, o conjunto das
     luminárias vistas do chão): a sombra do kart fica nítida junto aos pneus e esbatida à
     volta; uma asna a 12 m quase não deixa marca, como na realidade.
   - Fazem sombra: karts, pilotos, pneus e blocos, pilares, a ponte e a varanda.
   - Não há trocas de "luz mais próxima com sombra", por isso as sombras não saltam nem
     tremem (centro agarrado à grelha de texels, como já se faz no sol).
3. **Luz indireta pré-calculada (GI).** É um volume de irradiância (*ambient cube*: 6
   direções por voxel, ~2 m × 1,5 m) calculado no arranque da pista por radiosidade num
   modelo simples do pavilhão: chão, paredes, teto, ponte, túnel e varanda, com as
   refletâncias reais.
   - Dá tetos escuros entre as luminárias, cantos mais escuros, o chão claro a devolver luz
     para baixo dos karts e o túnel escuro.
   - Substitui o `RoomEnvironment` uniforme. O GTAO do ecrã continua a escurecer só esta luz
     indireta.
   - Faz-se num Web Worker, com o resultado em cache por pista. O objetivo é < 300 ms.
4. **Sondas de reflexos pré-calculadas.** No arranque, capturam-se 3 a 6 cubos HDR do
   pavilhão já iluminado (luminárias a brilhar com a luminância certa), passados pelo PMREM.
   - Projeção na caixa do pavilhão (*box projection*): os reflexos das luminárias ficam no
     sítio certo e deslizam na carenagem quando o kart anda.
   - A sonda dinâmica do kart do jogador (Alto) mantém-se e passa a ver as luminárias HDR.
5. **Exposição por zona.** Há uma EV100 interior (~8,5) e a exterior (15). No Montijo
   mistura-se em log pelo `hallMix`, em ~1 s, como uma câmara a entrar num pavilhão: de
   dentro, a porta aberta vê-se estourada; de fora, o interior vê-se escuro.

## 4. Fases

Um commit por fase. Em cada uma: capturas antes/depois com a GPU a sério (de bordo, de
perseguição, no túnel, na porta do Montijo), tempo de frame, e os testes da área tocada.

| # | Fase | O que entra | Como se verifica |
|---|---|---|---|
| 1 | **Pavilhão de noite** | `LightRig` com modo `hall`: o sol não entra (clarabóias fechadas e escuras, vidro a refletir o interior; no kart-indoor lá fora é noite); EV100 interior e mistura no Montijo; luminárias com luminância física e CCT; painel `?tune` "luz · pavilhão"; primeiro IBL capturado do próprio pavilhão em vez do `RoomEnvironment` | capturas; `?lightdebug` (falsa cor) com a pista perto do cinzento médio e as luminárias no topo sem magenta |
| 2 | **Luminárias a sério** | módulo `render/light/fixtures.ts`: tipos (LED high-bay, painel LED, régua fluorescente, projetor), fluxo, CCT, distribuição; novo traçado das luminárias por cima da pista em cada pavilhão (kart-indoor: high-bays a ~7 m; Montijo: réguas fluorescentes + LED azul nas barreiras); grelha no shader (difusa + especular) | teste headless `hall-light-test`: iluminância na linha da pista (média, Emin/Emed), túnel; capturas dos brilhos no volante e na carenagem |
| 3 | **Sombras das luminárias** | luz de sombra vertical com PCSS largo, cascata do cockpit (braços e mãos no volante), kart, piloto, barreiras, pilares, ponte; iluminação própria do túnel (réguas LED nas paredes) | capturas: sombra por baixo do kart, pilares, túnel; sem tremer a andar (vídeo curto por CDP) |
| 4 | **GI pré-calculada** | `render/light/hallBake.ts` (Worker): radiosidade + volume de ambient cube em textura 3D; gancho no `lights_fragment_maps`; tempo do bake e cache | teste headless do bake (energia conservada, túnel mais escuro, teto entre luminárias mais escuro, cantos); capturas com e sem (`?fx=-hallGI`) |
| 5 | **Reflexos** | sondas na caixa do pavilhão, escolha por proximidade com mistura suave; sonda dinâmica do jogador com as luminárias HDR; afinar SSR no interior (carroçaria, viseira, vidro do painel, metal) | capturas de bordo a passar por baixo de uma fila de luminárias (3–4 frames seguidos) |
| 6 | **Piso** | asfalto indoor e betão afagado: rugosidade variável (mapa procedural), linha de borracha mais escura e mais lisa (brilho ténue), marcas de pneus, juntas e imperfeições; os brilhos das luminárias no chão (SSR + sonda) | capturas rasantes de bordo; `surface-test` não muda (é só render) |
| 7 | **Atmosfera e câmara** | neblina ténue com dispersão nos cones das luminárias (pós-processo analítico sobre a profundidade, só as luminárias perto); pó no ar a cintilar debaixo das luzes; *bloom* físico de pouca energia (só as fontes, sem halo geral); afinação da adaptação e da cor; luz do dia a entrar pelo portão do Montijo (sol + céu pela abertura) | capturas; falsa cor; tempo de frame |
| 8 | **Níveis e desempenho** | política por nível: Baixo (grelha só difusa, GI, sem sombra das luminárias), Médio (+ especular, + sombra), Alto (tudo); novos ids FX (`hallLights`, `hallShadows`, `hallGI`, `hallProbes`, `hallHaze`); medir fps nas duas pistas; suite completa + build | fps antes/depois; suite completa |

## 5. Decisões tomadas por omissão (confirmar)

- **Noite lá fora no kart-indoor:** as clarabóias ficam escuras (noite). Alternativa: cobertura
  cega, sem clarabóias.
- **Montijo:** o exterior continua de dia. Só o pavilhão passa a luz artificial, e a luz do dia
  entra pelo portão (o último ponto do pedido). Um "modo noite" geral (Montijo de noite, com o
  LED roxo da `hero.jpg`) fica como extra, fora deste plano.
- **Montijo, tipo de luz:** réguas fluorescentes frias (a época do mapa, 2022), com a fita LED
  azul das barreiras a dar alguma luz ao chão junto a elas.
- **Pilotos e karts dos outros** (fantasmas, online) recebem a luz da grelha e a GI, mas sem
  sonda dinâmica própria (como hoje).

## 6. Riscos

- **Custo no shader:** a grelha lê até 8 luminárias por fragmento. Se pesar no Médio, baixa
  para 4 e usa a GI para o resto.
- **Bake no arranque:** se passar de ~300 ms, reduz a resolução do volume ou guarda-o em
  IndexedDB.
- **Sombra vertical única:** sob uma fila de luminárias, um kart real tem 2 ou 3 sombras
  fracas, e aqui vai haver uma só, esbatida. Aceitável; se não convencer, junta-se uma
  segunda luz de sombra inclinada só na cascata do kart.
- **Reflexos nos karts dos outros:** sem sonda própria, usam as sondas fixas (box projection).
  Ficam bem a média distância; de perto notam-se menos do que os do kart do jogador.

## 7. Registo

- **Fase 1 — pavilhão de noite.** `light/hallLight.ts` (descrição `HallInfo` que os construtores
  dos pavilhões anexam, materiais das luminárias, CCT, luminância calibrada para `HALL.lux`),
  `light/hallEnv.ts` (IBL do próprio pavilhão em vez do `RoomEnvironment`), `light/hallShader.ts`
  (gancho comum; por agora só a escala dos emissivos). `LightRig.setHall`: sol apagado num
  pavilhão inteiro, EV100 interior 8,6 (mistura pela posição no Montijo), neblina interior, a
  adaptação do olho com a referência escalada. Clarabóias fechadas (placas escuras). Fita LED
  das barreiras com luminância física (900 cd/m²). Luminárias: kart-indoor 4500 K, Montijo
  (réguas) 5800 K, ~45 kcd/m² para 500 lx.
- **Fase 2 — luminárias.** Em vez de textura (o material do asfalto já usa as 16 unidades de
  textura), as luminárias de cada pavilhão são uma grelha regular (`LampLattice`) e o shader
  encontra as vizinhas só com contas (`hallShader.ts`: ku × kv lâmpadas à volta, janela de
  alcance suave, cos^n, inverso do quadrado, ponto representativo de Karis para esferas e tubos,
  rugosidade alargada pelo tamanho da fonte). kart-indoor: 264 campânulas LED Ø 0,45 m a ~8 m
  (250 kcd/m²); Montijo: 425 réguas de 1,5 m a 6 × 4 m (27 kcd/m²). O IBL do pavilhão passou a
  ser só a luz indireta (sem as luminárias: não há luz a dobrar) e as luminárias saíram da
  sonda de reflexos (o brilho delas é o do shader). `fullHallInfo`/`partialHallInfo` são puras
  (construtores e testes usam as mesmas). Novo `hall-light-test` (no CI): 500 lx ± 15 %,
  Emin/Emed 0,91 (indoor), 0,69 (Montijo), 0,82 (Montijo interior); na ponte ~2× (mais perto
  das luminárias). Corrigido: o brilho do sol na viseira (câmara de bordo) usava uma cor
  branca fixa quando o sol estava apagado — era a "neblina" por cima da pista; raios de sol e
  brilho na viseira apagam-se dentro dos pavilhões (`INDOOR.mix`).
- **Fase 3 — sombras.** Dentro de um pavilhão as sombras em tempo real (mapa do carro/cockpit
  e as duas cascatas) passam a verticais (`fx/csmCascades.ts: setShadowOverhead`), com a câmara
  da sombra logo abaixo das luminárias (o teto, as asnas e as luminárias não tapam; a ponte tapa
  o túnel). A penumbra física usa o tamanho aparente do conjunto das luminárias (24°, obstáculo
  até 5 m: sombra do kart nítida junto aos pneus, suave à volta). A grelha do shader reaproveita
  a visibilidade já calculada no ciclo do "sol" (`csmLastVis`; o sol não ilumina lá dentro). No
  Montijo, a sombra passa a vertical e o sol apaga-se quando a câmara passa a meio da porta. As
  sombras de contacto seguem a mesma direção. O túnel tem luz própria: as réguas do teto são
  luminárias extra no shader (até 8, 12 kcd/m², alcance 7 m); a faixa escura pintada no chão do
  túnel deixou de ser usada no pavilhão. Nota: `?lightbuf=` (depuração das sombras) fica branco
  dentro dos pavilhões (a exposição interior é ~90× a de fora).
- **Fase 4 — luz indireta (GI).** Em vez de um volume pré-calculado em textura (o material
  do asfalto não tem unidades de textura livres), os volumes grandes que tapam a luz
  refletida são caixas: as rampas maciças aos bocados, o teto e as paredes do túnel e a
  varanda do bar (`light/hallGI.ts`, `bridge.ts: crossingOccluders`). No shader, cada ponto
  perde a fração da luz do ambiente que essas caixas ocupam no hemisfério dele. É o fator de
  forma exato de Lambert das faces visíveis, com o integral de aresta de Heitz (LTC), sem
  acos. Escurece a difusa indireta e os reflexos do ambiente.
  - O teste confere com raios (Monte Carlo) a ±0,15. Valores: no chão do túnel 0,18, no
    topo da ponte 1, junto à rampa 0,35–0,65, na pista aberta 1.
  - O escurecimento fixo (×0,3) do interior do túnel deixa de se aplicar quando a GI está
    ligada.
  - Novo id FX `hallGI` (Alto e Médio; `?fx=-hallGI` desliga).
  - Custo medido no Chrome headless, com a máquina carregada: ~11 % no kart-indoor. Quase
    não depende do número de caixas (12 ou 23), por isso ficam 13: é o peso do próprio
    shader. A rever na fase 8.
- **Fase 5 — reflexos.** O ambiente do pavilhão é projetado na caixa dele (*box projection*,
  `hallShader.ts: hlBoxProject`). O raio refletido vai até às paredes, ao chão ou ao teto, e
  lê-se o cubo na direção do ponto de captura até aí. Os reflexos das paredes, dos painéis e
  do chão ficam no sítio certo e deslizam quando o kart anda, nos materiais de todos e no
  Médio.
  - Nas rugosidades altas volta ao reflexo normal (mistura por rugosidade²).
  - A sonda dinâmica do veículo do jogador (Alto) é captada do próprio veículo e fica sem
    projeção (`HL_OWN_ENV`).
  - As luminárias continuam fora do cubo e da sonda, de propósito: o brilho de cada uma
    vem da grelha analítica, com a forma e a posição certas, sem aparecer a dobrar.
  - O SSR não precisou de mudanças.
- **Fase 6 — piso.** O chão do pavilhão (epóxi afagado) passa de uma rugosidade de 0,55
  igual em todo o lado a um mapa de rugosidade com base 0,3, brilhante. As manchas escuras
  são mais polidas (0,16) e as claras mais baças (0,55). A borracha (0,7), as juntas
  cortadas (0,85) e a tinta das faixas (0,45) são mates. Os reflexos das luminárias e das
  paredes no chão ficam partidos, como num pavilhão a sério. O asfalto da pista já tinha a
  trajetória emborrachada mais lisa (0,84 → ~0,6), pó e "marbles" junto às barreiras:
  ficou como estava.
- **Fase 7 — atmosfera e câmara.**
  - **Brilho das fontes.** Novo `post/hallBloom.ts`, só dentro dos pavilhões (o exterior
    continua sem bloom). O limiar é relativo à exposição (12× o branco), por isso só as
    luminárias passam. A energia é pouca (0,004, raio 0,15): um 0,035 fazia um véu geral,
    porque as fontes estão ~2500× acima do branco. No Montijo acende com a mistura
    interior/exterior.
  - **Pó, fumo e detritos.** Tinham as cores do dia fixas no código e dentro ficavam ~85×
    claros demais, iluminados de lado pelo "sol". Agora seguem a luz do sítio
    (`DUST_LIGHT`: luz do pavilhão / luz do dia, com a cor das luminárias) e, dentro, a
    luz vem de cima.
  - **O que não foi preciso fazer.** A neblina nos cones das luminárias ficou a da névoa da
    fase 1: um passo volumétrico próprio custava mais do que se nota a 500 lx. A luz do dia
    pelo portão do Montijo já vinha da fase 1.
  - Novo id FX `hallHaze` (Alto).
- **Fase 8 — níveis e desempenho.**
  - **Política final.** A grelha de luminárias está sempre ligada: sem ela um pavilhão de
    noite fica às escuras, e o custo não depende do número de luminárias. As sombras das
    luminárias vêm com o `csm` (Médio e Alto). A GI (`hallGI`) está no Médio e no Alto. O
    brilho das fontes (`hallHaze`) está só no Alto, onde já há pipeline de pós-processamento.
    No Baixo o túnel volta à faixa escura pintada.
  - **Fps.** Medidos no Chrome headless (Metal, 1280×720, máquina carregada; servem para
    comparar entre si):

    | Nível | kart-indoor | KIRO |
    |---|---|---|
    | Baixo | ~42 fps | — |
    | Médio | ~20 fps | — |
    | Alto | ~16 fps | ~19 fps |

  - **Verificação.** A suite completa da CI passou (21 testes) e o build está limpo. O
    exterior fica como estava: a GI, a projeção na caixa, o bloom e a luz do pó só atuam
    dentro.
- **Depois (queixas do utilizador: névoa no horizonte e lag).**
  - **Névoa.** Era a "miragem" do ar quente (`post/heatHaze.ts`): mistura uma cor de céu
    em valor absoluto, afinada para o dia. Dentro, com ~200× menos luz, ficava uma faixa
    branca no asfalto ao fundo. O ar quente do asfalto ao sol passa a zero dentro dos
    pavilhões (o tremor do escape mantém-se).
  - **Desempenho.** Medi por partes, com `window.rcHL` em `?debug`: a grelha pesava ~25 %,
    as réguas do túnel ~15 % (eram avaliadas em todo o pavilhão) e a GI ~30 % (as caixas
    das rampas são grandes, por isso quase todas eram calculadas exatamente em todo o
    lado). Mudou:
    - as réguas só se avaliam dentro da caixa do túnel com o alcance delas (`hlInfo[7]`);
    - a GI usa o fator de forma exato só perto (2,5× o tamanho da caixa) e, mais longe,
      cada face como fonte pontual;
    - na grelha, os limites do ciclo são por fragmento (à altura dele), o material só se
      copia uma vez e o GGX completo só corre dentro do lobo especular.
  - **Resultado.** A luz dos pavilhões passou de ~40 % para ~24 % do frame.
  - A GI sai do Médio (fica só no Alto).
  - Um alcance mais curto das luminárias foi experimentado e abandonado: cortava luz real
    e a ponte ficava com 4–5× a luz do chão.
