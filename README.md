# RC Racing

Jogo de corridas de carros telecomandados (RC) para o browser, com física realista.

**Jogar:** https://jpecko.github.io/rc-racing-game/

## Estado atual (v0.1)

- Contra-relógio com um carro, numa pista de exemplo em terra batida ("Quinta do Pó")
- Buggy 1/10 4WD com física própria:
  - pneus com Magic Formula de Pacejka simplificada e círculo de atrito combinado
  - transferência de carga longitudinal e lateral, filtrada como suspensão
  - tração 4WD repartida, travão, marcha-atrás tipo ESC, servo de direção com velocidade limitada
  - colisões com as barreiras por impulsos (o carro roda ao bater)
- Sistema de pisos (terra batida, terra solta, alcatifa, asfalto, relva), preparado para pistas mistas
- Volta lançada, 3 setores, delta em tempo real contra a melhor volta
- Carro fantasma da melhor volta (guardado no browser)
- Nome e cor do carro editáveis
- Câmaras: perseguição, palanque (como um piloto RC real) e vista de cima

## Controlos

| Tecla | Ação |
| --- | --- |
| ↑ / W | Acelerar |
| ↓ / S / Espaço | Travar / marcha-atrás |
| ← → / A D | Virar |
| R | Repor o carro na pista (anula a volta) |
| C | Mudar de câmara |
| G | Ligar/desligar fantasma |
| Esc / P | Pausa |

## Desenvolvimento

```bash
npm install
npm run dev          # servidor local em http://localhost:5173
npm run build        # build de produção em dist/
npm run check-track  # valida a geometria da pista
npm run sim-test     # testes de física sem gráficos
npm run bot-lap      # piloto automático dá voltas (física + cronometragem)
npm run slalom-test  # trocas rápidas de direção (estabilidade)
```

### Estrutura

```
src/
  physics/   car.ts (dinâmica do carro), surfaces.ts (pisos), collision.ts
  track/     track.ts (geometria, consultas), tracks.ts (definições de pistas)
  render/    cena Three.js: pista, carro, pó, câmaras
  game/      ciclo de jogo, cronometragem, fantasma, HUD, definições
scripts/     ferramentas de validação em Node
```

A física corre num passo fixo de 1/360 s, independente da taxa de frames.

## Próximos passos

- Corrida com oponentes (IA), número de mangas e tabela de pontos
- Editor de pistas com zonas de pisos diferentes
- Saltos e relevo
- Som do motor
