# Get Lunch

Serverless lunch menu aggregator for restaurants in Malmö's Västra Hamnen. Scrapes restaurant websites daily, normalises the data, caches it in DynamoDB, and serves it via a single-page frontend on API Gateway/Lambda.

## Supported restaurants

COMO · Holy Greens · ICA Maxi · Kockum Fritid · Kolga · Kontrast · La Fonderie · Laziza · Lokal 12 · Lokal 17 · MiaMarias · Niagara · P2 · PAPI · Spill · Taste · Ubåtshallen · Varv

## Setup

```bash
yarn install
```

## Running locally

```bash
yarn start            # Local API server
yarn dev:collection   # Run data collector locally
```

## Testing

```bash
yarn test             # Full suite
yarn test:parsers     # Parser tests only
yarn test:collector   # Data collector tests
yarn test:api         # API server tests
```

## Deployment

The Serverless configuration is `serverless.yml`. A push to `main` deploys the prod stage through GitHub Actions (`.github/workflows/deploy.yml`).

## Architecture

- **Data collector** — scheduled Lambda that scrapes all restaurant sites and writes to DynamoDB
- **API server** — Lambda behind API Gateway that reads cached data and serves an HTML page
- **Parsers** — one per restaurant, each extending a shared `BaseParser` class with circuit breaker protection
