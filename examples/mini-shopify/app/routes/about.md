---
title: How a shop opens
---

# How a shop opens

Each shop keeps its products in a database of its own. Nothing opens it at startup: the first request that names the shop does, and a minute without use closes it again.

```mermaid
flowchart LR
  request[Request for /s/acme] --> known{Shop in the platform database?}
  known -- no --> missing[404]
  known -- yes --> open{Already open?}
  open -- yes --> query[Run the query on its database]
  open -- no --> migrate[Open it and apply the migrations] --> query
  query --> idle[Closed after a minute without use]
```

`ShopDatabases` in `modules/shops/shops.ts` is the `LayerMap` that does this, from a slug to that shop's database.
