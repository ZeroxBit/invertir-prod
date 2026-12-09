# Invertir Pro

Plataforma web de análisis e inversión en mercados financieros: portada de mercados, fichas de activo, gráficos de precio, análisis técnico, datos fundamentales, noticias, calendario de resultados, favoritos, portafolio y alertas. Es un proyecto de pruebas para uso local y de una sola persona; la información no es asesoría de inversión.

Es un monorepo TypeScript gestionado con pnpm workspaces y Turborepo:

- `apps/web`: frontend con Next.js.
- `apps/api`: API REST y WebSocket con NestJS.
- `apps/worker`: jobs de ingesta, indicadores, noticias, calendario de resultados y alertas (NestJS standalone + BullMQ).
- `packages/*`: código compartido (`shared`, `market-data`, `indicators`, `fundamentals`, `portfolio`, `alerts`).

El plan completo (funcionalidades, arquitectura, fases y riesgos) está en [docs/PLAN.md](docs/PLAN.md).

## Requisitos

- Node.js 24 (ver `.nvmrc`)
- pnpm 10
- Docker (para PostgreSQL/TimescaleDB y Redis en desarrollo)

## Comandos principales

```bash
pnpm install            # instala las dependencias
docker compose up -d    # levanta los servicios de infraestructura
pnpm dev                # arranca todas las apps en modo desarrollo
pnpm build              # compila todos los paquetes y apps
pnpm lint               # ejecuta ESLint
pnpm typecheck          # comprueba los tipos
pnpm test               # ejecuta las pruebas
pnpm format             # formatea el código con Prettier
```
