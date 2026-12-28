# Recursos e licenças

Todos os modelos de terceiros incluídos são **CC0 1.0 (domínio público)** — podem ser usados,
modificados e redistribuídos sem restrições nem atribuição obrigatória. Fica aqui o
registo e o crédito aos autores na mesma.

## Cenário — `public/assets/env/`

Origem: [Poly Haven](https://polyhaven.com) — licença: [CC0](https://polyhaven.com/license)
("Our assets are all licensed as CC0"). Modelos digitalizados (fotogrametria) ou com
texturas fotografadas; nenhum tem marcas nem logótipos.

| Modelo | Uso no jogo | Autores (Poly Haven) | Licença |
| --- | --- | --- | --- |
| [Island Tree 01](https://polyhaven.com/a/island_tree_01) | `olive_a` (árvore de copa larga, tipo oliveira) | Rob Tuytel (digitalização), Rico Cilliers (limpeza) | CC0 |
| [Island Tree 02](https://polyhaven.com/a/island_tree_02) | `olive_b` | Rob Tuytel (digitalização), Rico Cilliers (limpeza) | CC0 |
| [Fir Sapling Medium](https://polyhaven.com/a/fir_sapling_medium) | `fir_a`, `fir_b` (abetos) | Rob Tuytel (fotografia), Rico Cilliers (modelação) | CC0 |
| [Boulder 01](https://polyhaven.com/a/boulder_01) | `boulder` | Rico Cilliers | CC0 |
| [Rock 07](https://polyhaven.com/a/rock_07) | `rock_07` | Jenelle van Heerden | CC0 |
| [Rock Moss Set 01](https://polyhaven.com/a/rock_moss_set_01) | `moss_a`, `moss_b`, `moss_c` | Kless Gyzen | CC0 |
| [Rock Moss Set 02](https://polyhaven.com/a/rock_moss_set_02) | `moss_d`, `moss_e`, `moss_f` | Kless Gyzen | CC0 |

### Alterações feitas (pipeline em `scripts/env-assets/`)

Os originais (glTF 1k, ~200 MB no total) **não** estão no repositório. O
`build-env.mjs` gera, de forma determinística, dois ficheiros (2,7 MB no total):

- `trees.glb` (1,5 MB): 4 árvores × 3 níveis de detalhe.
  - Tronco digitalizado simplificado com meshoptimizer (3000 / 700 / 200 triângulos).
  - Ramos: os raminhos pequenos são descartados e o resto simplificado.
  - Folhas das oliveiras: cada folha digitalizada (uma peça da malha) passa a um
    cartão de 2 triângulos com o mesmo recorte do atlas; fica só uma fração das
    folhas (≈6800 / 1600 / 450), aumentadas para manter a cobertura da copa, com
    normais curvadas para fora da copa.
  - Abetos: as agulhas modeladas (71 mil peças) servem só para medir o volume da copa;
    em cada voxel fica um cartão com um dos raminhos fotografados do atlas.
  - O alfa dos atlas de folhas/raminhos sai do fundo preto das texturas originais.
  - LOD0 ≤ 20 mil triângulos (oliveira grande), LOD2 ≤ 1100.
- `rocks.glb` (1,2 MB): 8 pedras (centradas e assentes em y = 0), cada uma com uma
  versão de 1200–3000 triângulos e outra de 320 (pedras pequenas das bermas).
- Texturas redimensionadas (256–1024 px) e convertidas para WebP; geometria
  quantizada e comprimida com `EXT_meshopt_compression`.

## Carro (buggy 1/10)

- **Modelo:** gerado por código em `src/render/car/` (sem ficheiros externos). Design genérico de
  um buggy 1/10 4WD "cab-forward", sem marcas, logótipos nem cópia de nenhum kit comercial.
  Procurou-se um modelo de carro RC com licença CC0 (Poly Haven, Kenney, Quaternius, ambientCG,
  exemplos glTF da Khronos, OpenGameArt): não existe nenhum digitalizado ("photoscanned"); o único
  modelo específico de RC encontrado no OpenGameArt é CC-BY 3.0 e de baixo detalhe, por isso não foi usado.
- **Texturas:** fibra de carbono e autocolantes da carroçaria gerados em canvas no arranque (sem ficheiros).
- **Pintura:** shader próprio (verniz + flocos metálicos procedimentais), em `src/render/car/materials.ts`.
