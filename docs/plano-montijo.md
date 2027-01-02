# Kartódromo do Montijo — plano de implementação

Pista Racing do Kartódromo do Montijo (Estrada Vaza Borracha 657, Alto Estanqueiro, Montijo),
inaugurado em 2017. O traçado é **misto: parte dentro de um pavilhão e parte ao ar livre**.
Será a 4.ª pista real do jogo, depois de Palmela e KIRO, e a primeira que junta interior e
exterior.

Estado: **plano**, sem código. Versão 2, de 2027-01-02: acrescenta o histórico do satélite,
as fotos de 2017 e de 2022 e o kart elétrico feito a partir do Sodi. O atalho ficou de fora
(ver §2).

Material de referência em `.claude/worktrees/_shots/montijo/` (não vai para o repositório):

| Ficheiro | O que é |
|---|---|
| `mapa-oficial.png` | o mapa que o utilizador usou quando lá foi |
| `mapa-anotado.png` | o mesmo mapa com as marcas A, B e M |
| `163235.jpg` | foto de 2017: vista geral do interior |
| `163254.jpg` | foto de 2017: boxes |
| `163437.jpg` | foto de 2017: exterior |
| `164020.jpg` | foto de 2017: o kart |
| `hero.jpg` | foto mais recente do interior, com luz LED roxa |
| `2022/` | **26 fotos de maio de 2022** (prova do Clube novobanco), a época do teu mapa, mais 2 fotos da Liqui Moly de 2024 |
| `historico-satelite.jpg`, `historico-exterior.jpg` | satélite de 2016 a 2026 |
| `osm.json`, `proj.py`, `overlay.png` | traçado do OSM e a projeção usada |

---

## 1. O que se sabe

| Dado | Valor | Fonte / confiança |
|---|---|---|
| Abertura | 2017 | vaiver.com; confirma-se no satélite (2016–2018 ainda sem pista exterior) |
| Comprimento | **870 m** em 2017; **≈976 m** no OSM atual | paraeles.pt (2017) / OSM. Há outros valores (900, 1142, 1370 m) sem data |
| Largura | **7 m constante** | paraeles.pt (2017) + Wikipédia |
| Recorde | 1:09.352 | SWS, sem data nem traçado |
| Traçados | "Principal" e "Inverso" | onpole.io; o jogo já tem o sentido inverso |
| Pavilhão | ≈100 × 100 m, rodado ~15°. A pista Racing ocupa uns 88 × 87 m a oeste; a faixa leste (~25 × 100 m) tem a pista Kids (2000 m², barreiras vermelhas e brancas sobre betão) e o bar no mezanino, virado para ela | OSM + fotos de 2017 |
| Karts em 2017 | Sodi **GT4R** (série GT) com Honda 270 cc, 40 karts | paraeles.pt |
| Karts agora | Sodi RX8 com Honda 270 cc | site oficial |
| Avaliações | "pista pequena mas muito técnica", "muitas curvas apertadas", "estreita, mal dá para ultrapassar", "muito exigente fisicamente", "não há uma reta com mais uns metros" | 116 avaliações no bussola-pt |
| Relevo | quase plano: EU-DEM 20–26 m (com ruído do edifício); Gridtime dá 3 m de desnível | OpenTopoData / Gridtime |
| Tempos amadores | **1:17.884** na "nova pista", outubro de 2022; **53.060 s** só no interior, 2025 | vídeos no YouTube (gml93Gw88to, IFK4v4utIR8), tempos dos próprios pilotos |
| Traçado só interior | em dias de chuva a corrida fica só dentro ("muitas curvas, principalmente se a corrida ficar indoor") | avaliação no bussola-pt + vídeo de 2025 |
| Partida | partida **tipo Le Mans** no exterior: os pilotos correm até aos karts, parados em fila junto à parede | fotos de 2022 (`2022/1.jpg`, `2.jpg`, `22.jpg`) |
| Gridtime (914 m, 10 curvas) | calculado automaticamente a partir do **mesmo OSM**, sem dados novos | gridtime.aluxzenlabs.com |

### O exterior mudou ao longo dos anos (satélite Esri Wayback)

| Período | Pátio leste |
|---|---|
| 2016–2018 | ainda sem pista: só caminhos de terra e o pavilhão |
| 2017 (foto) | pátio de **betão** com um traçado sinuoso de **pneus vermelhos e brancos** e tábuas pretas à frente. Tem uma faixa azul "KARTÓDROMO MONTIJO" na parede do pavilhão |
| 2019–2020 | traçado sinuoso de barreiras no pátio leste; o laço a sudeste já em asfalto |
| **2022** | **reta dupla com gancho a norte**, barreiras e corretores **vermelhos e brancos**, mais o laço a sudeste. **É o exterior do teu mapa** |
| 2023–2026 | o mesmo desenho, com asfalto novo (mais escuro) e barreiras pretas e brancas |

### E o interior também

Comparei o teu mapa com o traçado do OSM (mapeado por volta de 2024–25). Pela ordem de
oeste para leste:

| | | | | |
|---|---|---|---|---|
| **OSM** | reta da meta | 3 ganchos compridos | caracol | exterior |
| **Teu mapa** | meta | caracol | ganchos em "U" | exterior |

Não é o mesmo traçado. Com barreiras modulares, o interior deve ter sido refeito desde então.
O teu mapa também não está à escala: comprime o interior na vertical mais ou menos 2,5×. A
fila de pilares que o mapa desenha (os pontinhos a meio, ~1 pilar por cada 10 m) dá a escala
horizontal.

---

## 2. Que traçado fazer

**Proposta**: o traçado principal (v1) é o **do teu mapa**, porque foi esse que conduziste.

- **Interior**: redesenhado a partir do mapa e esticado para caber na parte Racing do pavilhão
  real (~88 × 87 m). A escala horizontal vem dos pilares e a vertical do fundo do pavilhão.
- **Exterior**: geometria real, tirada do satélite de 2022–23 e do OSM, porque essa parte
  não mudou de forma.
- **Comprimento esperado**: ~900–1000 m, a confirmar depois do ajuste. Bate com os 870–976 m
  das fontes.
- **Variante "só interior"**: a corrida dos dias de chuva, que fecha a volta dentro do
  pavilhão (~53 s por volta). É útil também como pista curta.
- **Variante futura**: o traçado atual do OSM (976 m) como "Montijo (atual)". Os dados já
  estão guardados e basta ajustá-lo com `cantos()`.
- **Partida Le Mans** (opcional, na competição): os karts começam parados em fila junto à
  parede do exterior, como nas provas reais. O piloto não corre até ao kart, mas todos
  arrancam ao mesmo tempo da fila lateral. Por omissão fica a grelha normal.

### Sentido, meta e boxes, pelo mapa e pelas fotos de 2017

- O sentido sobe pela faixa da esquerda (seta ↑).
- **Reta da meta (M)**: a faixa larga com a grelha em "L" brancos e a linha de xadrez.
- **Boxes**: ao lado da reta da meta, do lado de dentro, separadas por barreira e com
  **chão pintado de azul-ciano**. Os karts ficam em 2 filas e há um mezanino por cima com
  gradeamento azul (foto `163254.jpg`).
- A faixa exterior à esquerda da reta da meta, com a seta e uma linha azul, é tratada como
  **entrada das boxes**.
- **Sem atalho**: nenhuma fonte o refere e pode já não existir. A ligação de 27 m do OSM
  (que corta o caracol) fica fora da pista. Se um dia o quisermos, é uma mecânica à parte:
  um troço alternativo que só se pode usar 1× por corrida.

---

## 3. Aspeto e cores

Proposta: fazer o visual de **maio de 2022**, a época do teu mapa. As fotos dessa prova
mostram tudo o que é preciso (pasta `2022/`). A luz LED roxa atual (`hero.jpg`) pode vir
depois como "modo noite".

### 2022: interior (`2022/23–27.jpg`)

- Barreiras com capas de PVC **laranja e cinzentas** (as mesmas de 2017), agora com uma **fita
  de LED azul/violeta no topo**.
- **Margem pintada de azul-ciano**, ~1 m, entre a linha branca e a barreira, a toda a volta.
- Corretores pintados pequenos, vermelhos e brancos, no interior de algumas curvas.
- **Pilares com proteção laranja até ~2,5 m**, paredes brancas com painéis grandes de
  patrocinadores e faixas penduradas.
- Chão com grelha de "L" brancos, setas brancas e **riscas laranja paralelas** junto à parede
  (zona de entrada e saída das boxes).
- Portões grandes nas paredes, por onde entra luz do dia (as aberturas para o exterior).

### 2022: exterior (`2022/1–22.jpg`)

- **Reta comprida ao longo da fachada leste**. Na parede do pavilhão há uma faixa enorme
  "KARTÓDROMO MONTIJO" e faixas verticais de patrocinador. Junto à parede há uma pala
  (cobertura) sobre a zona dos karts.
- **Margens largas (2–3 m)**: linha branca, depois uma faixa **branca larga com uma risca
  vermelha** nas curvas e **corretores pintados em blocos vermelhos e brancos** ao longo das
  retas, até aos pneus.
- **Pneus de carro pintados de vermelho e de branco**, em blocos, 2 de altura, com **cinta
  preta** à frente em alguns troços.
- **Ilha de chicane**: um anel de pneus vermelhos sobre um triângulo pintado em raios
  vermelhos e brancos, no meio da pista (`2022/12.jpg`, `18.jpg`).
- Asfalto cinzento claro, gasto e remendado.
- Ao fundo: vedação de rede, armazém SECIL, **pórticos azuis da autoestrada (A33 / N11)**,
  postes de alta tensão e candeeiros.
- **Karts de 2022: pretos com detalhes vermelhos**, com arco de segurança. Em 2017 eram
  laranja e brancos.

### 2017 (referência extra)

### Interior (fotos `163235.jpg`, `163254.jpg`)

- **Asfalto** preto e liso, com **linha branca contínua** na borda.
- **Margens**: entre a linha branca e a barreira há ~1 m de asfalto, **pintado de azul-ciano
  em vários troços**, sobretudo no interior das curvas e à volta das ilhas. As linhas azuis do
  teu mapa são isto.
- **Corretores pintados** (planos) **vermelhos e brancos** no interior das curvas, como os
  pontilhados vermelhos do mapa.
- **Barreiras**: blocos modulares com capas de PVC almofadadas, em segmentos **laranja e
  cinzento escuro**, à altura do joelho. Há pneus pretos empilhados junto às paredes e
  bandeirinhas amarelas, azuis e verdes nas ilhas.
- **Pilares** de betão brancos, com **proteção laranja até ~2 m** e pneus pendurados em
  alguns.
- **Teto**: vigas de betão pré-fabricado cinzentas, painéis de luz fluorescente e clarabóias.
- **Paredes** brancas com uma faixa laranja e cinzenta junto ao chão, bandeiras de países
  (Portugal, Brasil, Angola, Alemanha, EUA…) e painéis.
- **Chão**: grelha com "L" brancos, linha de xadrez e setas brancas.

### Exterior (2022, foto de 2017 e satélite)

- Asfalto cinzento, com uma margem mais larga.
- Barreiras de **pneus vermelhos e brancos** empilhados, com tábua preta à frente nas curvas.
- Corretores vermelhos e brancos.
- Faixa azul "KARTÓDROMO MONTIJO" na parede leste do pavilhão.
- À volta: betão, terra e gravilha clara. Ao fundo, silos industriais, pórticos da autoestrada
  e postes de alta tensão, que servem de pano de fundo, como na foto.

### Identidade

Laranja `#e8782a`, preto e branco. A receção tem paredes laranja e teto em xadrez, e a
fachada tem faixas laranja e preta. O pódio tem 5 degraus e um painel grande por trás.

### Marcas

O nome da pista é real, como em Palmela e na KIRO. Os **patrocinadores e a marca do kart são
inventados**: nada de "Sodi", Liqui Moly, etc. desenhados no jogo. Uso as mesmas cores e o
mesmo estilo de decoração.

---

## 4. Margens (o que muda no motor)

Hoje há dois modelos: escapatória de relva (Palmela, KIRO) e parede na borda do asfalto
(Indoor). Falta um terceiro: **asfalto até à barreira, com uma linha branca a marcar a pista**.

- **Física**: `runoff: { width, surface: 'asphalt' }` já quase serve. Falta:
  1. largura por troço: ~1 m dentro e ~2–2,5 m fora. Proposta: `runoff.spans?: { from, to, width }[]`,
     que alimenta `barrierAt`, que já é por amostra;
  2. a margem com a mesma aderência do asfalto, sem pó e sem dano de relva.
- **Render**:
  - linha branca de 10–12 cm;
  - margem pintada (`paint?: { from, to, side, style }[]`): ciano dentro; fora, faixa branca
    larga com risca vermelha nas curvas e blocos vermelhos e brancos nas retas;
  - corretores pintados planos (uma variante dos que já existem, sem relevo);
  - sem a franja de terra na borda.
- **Linha de corrida**: a IA/bot pode usar até ~0,5 m da margem.
- **Testes** no kart-test: "roda na margem não abranda" e "barreira bate".

---

## 5. Pavilhão parcial (dentro e fora na mesma volta)

1. **`venue.indoor.hall` em polígono** (o pavilhão está rodado), com `doors` nos sítios onde a
   pista atravessa a parede.
2. **O cenário exterior continua ativo**: terreno, céu, estacionamento e estrada. Só o chão
   dentro do polígono passa a betão.
3. **Luz que muda conforme a posição**: `LightRig` mistura o IBL de sala com o do céu, pelo
   sítio onde estão o kart ou a câmara, com uma transição de ~1 s nas portas. A adaptação da
   exposição já existe: ao sair, o sol encandeia e estabiliza.
4. **Sem sol nem vento dentro**: a sombra do telhado, ou forçar "sem sol" dentro do polígono.
5. **Luz interior**: fluorescente, branca e fria (a da época do mapa).
6. **A pista Kids** e o bar no mezanino ficam como cenário na faixa leste, e a câmara
   "palanque" fica no mezanino das boxes (de onde foram tiradas as fotos).
7. **Som**: reverberação dentro e som seco fora. Se ainda não existir, fica como melhoria.

---

## 6. O kart: elétrico de aluguer, à imagem do Sodi

O que pediste: **usar o Sodi como modelo para um kart elétrico novo.** Proposta:
`kart: 'rental'`, no menu "Kart elétrico de aluguer", predefinido no Montijo. O kart elétrico
atual continua no Indoor.

### Aspeto (foto `164020.jpg`, Sodi GT de 2017)

- **Para-choques de plástico preto à volta toda**, largo e baixo, com a frente envolvente.
- Cores: **preto com vermelho**, como os karts de 2022, ou laranja avermelhado, branco e
  preto, como os de 2017. A pintura depende da cor do piloto, como nos outros karts.
- Carenagem com riscas curvas. O logótipo fica
  **inventado**, em letra cursiva como o do Sodi.
- Nariz alto e estreito com placa branca e número preto grande.
- **Banco de plástico preto de costas altas** e **arco de segurança preto alto** atrás do banco.
- Volante pequeno de 3 braços, coluna cromada, chassis de tubo cinzento e chão de alumínio.
- Slicks em jantes prateadas.
- Onde o Sodi tem o motor Honda (à esquerda, com capa branca e laranja), o elétrico tem uma
  **caixa de baterias** com capa do mesmo estilo e um motor compacto no eixo traseiro.
- Base: o modelo do elétrico atual (`render/kart/electric.ts`), que já tem para-choques à
  volta, com carroçaria nova.

### Física (referência: Sodi RSX2, o elétrico de aluguer deles)

- **186 kg** com baterias de lítio, mais o piloto. Medidas 1865 × 1350 mm.
- Motor síncrono com binário desde parado, mas **limitado como um aluguer**:
  - **~60–65 km/h** de máxima (a do 270 cc);
  - 0–50 km/h em ~3,5–4 s;
  - o elétrico atual chega aos 80 km/h e faz 0–50 em 2,3 s.
- Pneus de aluguer duros: **menos aderência do que os outros dois karts**. Desliza mais cedo
  e de forma progressiva, como gostas ("realismo acima da facilidade"). Sem rotações bruscas,
  e continua a ser fácil de recuperar.
- Sem controlo de tração, porque um aluguer não o tem. O motor pode ter uma rampa de binário
  suave, como a dos Sodi, que faz parte do motor e não é uma ajuda ligada.
- Travão atrás, forte.
- **Alvo de tempo**: a volta de teclado e o bot entre 1:10 e 1:18. Referências: o recorde
  SWS de 1:09.35 como teto e um amador de 2022 a fazer 1:17.9. O alvo ajusta-se ao
  comprimento final do traçado.
- **Som**: zumbido elétrico mais grave que o do elétrico atual, mais o barulho da corrente e
  dos pneus.

---

## 7. Fases

Cada fase fecha com build verde, os testes da área, uma captura de ecrã com a GPU e o preview
4173 atualizado. Faço commit no fim de cada fase se disseres.

| # | Fase | Entregável | Teste |
|---|---|---|---|
| 1 | **Traçado** | `kartMontijo.ts`: interior redesenhado a partir do teu mapa (polígono `cantos()` à escala do pavilhão), exterior ajustado ao satélite, 7 m, meta e sentido; entra em `KART_TRACKS` com o kart elétrico atual até haver o novo | `check-track`, volta de teclado no kart-test, captura de cima sobre o satélite, **a tua validação do desenho** |
| 2 | **Margens** | `runoff.spans`, margem de asfalto, linha branca, pintura ciano, corretores pintados; barreiras à distância certa | kart-test (margem / barreira), volta de teclado sem toques nas barreiras |
| 3 | **Pavilhão parcial** | `hall` em polígono + portas, terreno e céu fora, luz a misturar dentro e fora, betão só dentro, faixa leste com a pista Kids e o bar | capturas dentro, na porta e fora; tempo de frame |
| 4 | **Vestir a pista** | dentro: barreiras PVC laranja e cinzentas com LED azul no topo (tipo novo de barreira), pilares com proteção laranja, grelha, setas, riscas laranja, boxes ciano com karts parados, portões com luz do dia. Fora: pneus vermelhos e brancos com cinta, ilha de chicane, faixa "KARTÓDROMO MONTIJO" e pala na fachada, pórticos da autoestrada, armazéns e postes ao fundo | capturas comparadas com as fotos de 2022 |
| 5 | **Kart elétrico de aluguer** | `KART_RENTAL` (física + som + modelo à imagem do Sodi), predefinido no Montijo e disponível no campo "Kart" | kart-test: máxima 60–65 km/h, sem rotações nos cenários de rotação, volta-alvo |
| 6 | Extras | variante só interior, partida Le Mans, traçado atual (OSM) como variante, "modo noite" com LED roxo, pódio e receção | — |

A fase 1 vem primeiro e precisa do teu OK ao desenho. A fase 2 vem logo a seguir. Depois,
3+4 (cenário) e 5 (kart) podem correr em paralelo com 2 agentes, a partir de um commit base
com os tipos novos.

---

## 8. Perguntas em aberto

1. Quando lá foste era assim como nas **fotos de maio de 2022** (`2022/cnb_sheet0.jpg` e
   `cnb_sheet1.jpg`)?
2. **Tempos**: quanto fazias por volta?
3. **Margens**: confirmas ~1 m dentro e um pouco mais fora?
4. Prints ou fotos tuas, sobretudo das **portas entre o pavilhão e o exterior**.

Fontes:
- [kartmontijo.com](https://kartmontijo.com/)
- [paraeles.pt (2017, fotos e dados)](https://www.paraeles.pt/amor-e-sexo/acelerem-aventura-alta-velocidade/)
- [vaiver](https://en.vaiver.com/setubal/montijo-kartodromo-do-montijo/)
- [onpole.io](https://onpole.io/circuitos/en/kartodromo-do-montijo)
- [bussola-pt (avaliações)](https://bussola-pt.com/363805/kartodromo-do-montijo)
- [Kart-Map](https://www.kart-map.com/en/circuits/kartodromo-do-montijo)
- [Kart-Center](https://kart-center.com/en/circuit/kart-dromo-do-montijo)
- [SWS](https://www.sodiwseries.com/en-gb/tracks/kartodromo-do-montijo-611.html)
- [Sodi RSX2](https://www.sodikart.com/en-gb/karts/rental/rsx2-43.html)
- [Clube novobanco, prova de maio de 2022 (fotos)](https://clubenovobanco.pt/eventos_cnb/prova-karting-montijo/)
- [Gridtime](https://gridtime.aluxzenlabs.com/en/circuits/pt/kartodromo-montijo)
- Guia 3D enviado pelo utilizador (montijo-karting-guia-3d…chatgpt.site): um resumo feito por
  IA, útil pelas fontes que cita (vídeos, fotos de 2022 e 2024, DGT). As medidas que dá são
  estimativas
- OSM, Esri World Imagery Wayback, EU-DEM

---

## Feito

### Fase 1: traçado (2027-01-02)

`src/track/defs/kartMontijo.ts` (`kart-montijo`), em `KART_TRACKS` e na volta ao teclado
do kart-test.

- **Leitura do mapa**: o mapa oficial desenha o interior **rodado 90°** (cima do mapa =
  leste). Rodado, as duas ligações ao exterior caem nas duas portas reais da parede sul
  (OSM): a saída a leste (u 73) e a entrada 9 m a oeste (u 64). A extensão do mapa no
  comprimento (~99 m à escala da largura da pista) bate com o pavilhão.
  - Reta da meta junto à parede norte, para leste. A meta fica a u = 40 (no mapa, ~42);
    a faixa das boxes fica entre a reta e a parede.
  - Lado leste para sul; gancho à esquerda ao fundo; saída.
  - Exterior: reta junto à fachada para norte, gancho norte, reta de fora para sul, laço
    à volta da ilha a sul.
  - Entrada; ao longo das paredes sul e oeste; caracol (oeste, sul, leste, gancho à
    direita à volta do pilar, oeste); parede oeste para norte; meta.
- **Eixos do pavilhão**: `pav(u, v)`, com u para leste e v para sul, a partir do canto
  noroeste (rodado ~15°). O interior usa u 6,5–73, fica a oeste, e a faixa leste
  (u > 77, ~23 × 101 m) fica livre para a pista Kids e o bar.
- **Espaçamento**: os troços paralelos passam a 10–13 m de eixo a eixo, os ganchos têm
  5,3 m de raio e as portas ficam a 9,8 m. Por isso há um `TrackDef.sectionGap` novo
  (2 m em vez dos 6 m da relva).
- **Exterior**: 8 vértices ajustados à linha do OSM (1582726914), com desvio médio de
  0,17 m.
- **Resultado**: **860 m** (870 m em 2017). `check-track` dá a pista válida, com um aviso:
  a reta antes da meta tem 17 m, tal como no mapa, onde a grelha dá a volta à curva.
- **Volta ao teclado** (elétrico atual, 80 km/h): **1:09.1**, sem toques nas barreiras
  (recorde real 1:09.35). O alvo do kart-test é 45–85 s.
- **Linha do bot** (`racingLine.ts`): nas pistas com margem de asfalto passa a respeitar a
  barreira de cada amostra (`barrierAt`), que encolhe entre troços e no interior das
  curvas. Sem isto o bot raspava 1,4×/volta. Nas pistas com relva nada muda: a KIRO
  continua a 1:06.7.
- **Imagens** em `.claude/worktrees/_shots/montijo/`:
  - `fase1-satelite.png`: traçado sobre o satélite;
  - `fase1-mapa-vs-desenho.png`: o teu mapa rodado ao lado do desenho;
  - `f1-*.png`: capturas do jogo.
  - Os scripts são `design.py`, `draw2.py` e `export.ts`.
- **Ainda como provisório**: as margens aparecem como relva (fase 2), não há pavilhão
  (fase 3) e o kart é o elétrico atual (fase 5).

### Fase 2: margens (2027-01-02)

- **Motor** (`track.ts`):
  - `runoff.paint` (`'none' | 'cyan' | 'apron'`) e `runoff.spans` (`{ from, to, side?, width?, paint? }`,
    frações da volta como os corretores).
  - A largura pedida por amostra alimenta `barrierAt`, que continua a encolher entre troços e
    no interior das curvas.
  - `Track.pavedMargin` (escapatória de asfalto) e `marginPaintAt(i, lado)`.
- **Render**:
  - Com margem de asfalto, a fita do piso vai até debaixo da barreira, que muda de distância
    ao longo da volta; a textura mantém a escala lateral.
  - A linha branca (13 cm) passa para a própria borda da pista: no mapa e no shader
    (`lineInset`).
  - Ciano gasto junto à borda; `apron` são blocos de 1 m, vermelhos e brancos, numa faixa de
    0,9 m.
  - Sem franja de terra, sem terra arrastada nas saídas e sem tufos de relva antes da
    barreira.
- **Montijo**: dentro, 1 m pintado de ciano; fora (0,247–0,598 da volta), 2,2 m com
  corretor pintado.
- **Testes** (kart-test): a margem é do mesmo asfalto, as larguras e a pintura estão certas,
  a roda na margem não abranda e a barreira bate para lá da margem.
- **Volta ao teclado**: 1:10.1, sem toques (as margens de dentro passaram de 1,2 para 1 m).
- **Ficou para a fase 4**: os corretores em relevo nas curvas de dentro continuam como nas
  outras pistas; as barreiras ainda são de pneus, e dentro serão de PVC.

### Fase 3: pavilhão parcial (2027-01-02)

- **`venue.hall`**: `{ at, dir, w, d, height }`, um retângulo rodado. `track/hall.ts` tem
  `hallLocal`, `hallWorld`, `hallInside` e `hallDoors`.
- **Portas**: abrem-se sozinhas onde a pista atravessa as paredes. No Montijo as duas
  passagens ficam a 9,8 m uma da outra e juntam-se num portão largo de ~24 m na parede sul.
  **Pergunta em aberto**: eram duas portas ou uma abertura só?
- **Edifício** (`render/facility/hallPartial.ts`):
  - paredes de bloco escuro com faixa laranja e painel por cima; chapa clara por fora;
  - asnas a cada ~12 m, com pilares interiores só onde não tocam na pista;
  - três faixas de clarabóias e réguas fluorescentes;
  - faixas publicitárias com marcas inventadas;
  - luz do dia a entrar pelo portão.
- **Chão**: betão em todo o pavilhão (`plan.paved`), por isso não há relva nem árvores
  lá dentro.
- **Luz**: `LightRig.setIndoorMix` passa do IBL do céu para o ambiente de sala conforme a
  câmara está dentro ou fora, suavizado em ~0,4 s. O sol fica tapado pela cobertura, através
  das sombras, e a adaptação do olho trata da exposição.
- **Barreiras**: nos troços de fora, a barreira não entra no pavilhão e fica encostada à
  fachada (regra em `Track.runoffBarrier`).
- **Margem de dentro**: voltou a 1,2 m. Com 1 m, o bot roçava a barreira na saída da
  última curva.
- **Volta ao teclado**: 1:10.4, sem toques.

### Fase 4: vestir a pista (2027-01-02)

- **Barreiras dentro** (`tyreBarrier.ts`, `buildPvcWall`): blocos de PVC de 1,2 m,
  alternadamente laranja e cinzentos, com fita de LED azul em cima. Ocupam o volume da física
  e são escolhidos sozinhos para as paredes dentro de `venue.hall`.
- **Barreiras fora** (`venue.barriers`): pneus em colunas vermelhas e brancas
  (`tyres: 'redWhite'`) e tela de borracha na volta toda (`belt: 'all'`).
- **Pilares** interiores com proteção de espuma laranja.
- **Boxes**: faixa ciano entre a reta da meta e a parede norte, com karts de aluguer parados.
- **Faixa leste**: a pista Kids pintada no chão e o bar com mezanino e guarda de vidro no
  canto nordeste.
- **Por fora**:
  - faixa "KARTÓDROMO MONTIJO" na fachada leste, a que dá para a reta de fora, e outra por
    cima do portão sul, com uma pala;
  - 8 armazéns industriais à volta, a partir do OSM, como pano de fundo.
- **Ainda não feito**: a ilha de pneus da chicane, os pórticos da autoestrada e os postes
  de alta tensão.

### Fase 5: kart elétrico de aluguer (2027-01-02)

- **Física** (`KART_RENTAL`, em `physics/kart.ts`):
  - 240 kg com o piloto;
  - 28 N·m até às 4800 rpm e limitador às 7000 rpm, o que dá **61,4 km/h** de máxima e
    **0–50 km/h em 3,6 s**;
  - pneus duros (`tireMu` 1,7, traseira 1,5: solta-se mais cedo do que o elétrico, menos do
    que o 125);
  - sem controlo de tração; travão de 300 N·m atrás.
- **Disciplina** `KART_R`: zumbido elétrico mais grave (`motorPitch` 0,42) e perfil do bot
  mais lento.
- **Terceiro kart** (`KartKind 'rental'`, sufixo `~aluguer`): nos menus de pista, no
  contra-relógio, na competição (escolha por manga) e no online. Passa a ser o kart
  predefinido no Montijo.
- **Modelo**: o do elétrico (para-choques em anel) com banco de plástico de costas altas,
  apoio de cabeça e arco de segurança preto escorado.
- **Testes** (kart-test): máxima 60–65 km/h, 0–50 km/h em 3,3–4,2 s e os cenários de pião
  do elétrico, sem nenhum pião.
- **Volta ao teclado no Montijo**: **1:15.7**, sem toques. O alvo é 68–82 s; o recorde real é
  1:09.35 e um amador fez 1:17.9.

### Fase 6: extras (2027-01-02)

- **Variante só interior** (`kart-montijo-interior`, 613 m): a saída liga à entrada por um laço
  na faixa leste do pavilhão. O pavilhão fica fechado, sem portas, e a pista Kids sai porque
  não cabe. Volta ao teclado: **55,2 s**, sem toques (em 2025 o interior real, com outro
  traçado, fazia ~53 s). Corre com os três karts, como as outras pistas.
- **Pódio** de 5 degraus (o 1.º laranja) com painel "KARTÓDROMO MONTIJO", junto ao bar.
- **Não feito**:
  - **Traçado atual (OSM)**: o interior do OSM (way 1263345031) é um esboço de cantos
    chanfrados, com faixas a 6–8 m umas das outras. Não cabe com 7 m de pista e barreiras sem
    o redesenhar à mão, a partir de fotos ou de um mapa novo.
  - **Partida Le Mans**: precisa de mexer na corrida (pilotos a correr até aos karts).
  - **Modo noite com LED roxo**: o jogo ainda não tem luz de noite.
