---
description: Every diagram type a `mermaid` block draws, and the syntax each reads
icon: chart-dots
---

# Diagrams

A `mermaid` block in a docs page is drawn by spacefn-diagram, in the page's light or dark theme. It reads a subset of [Mermaid](https://mermaid.js.org)'s syntax for each of the 22 types below. Anything outside it draws an error that names the line, rather than a wrong diagram.

Every type takes front matter with a `title`, and `%%` comments. Graph edges are drawn as smoothstep lines; ask for curves with `config.flowchart.curve`:

````md
```mermaid
---
config:
  flowchart:
    curve: basis
---
flowchart LR
  A --> B
```
````

Each section below starts with the line a diagram opens with, then draws a sample using most of what the type reads. Add `.md` to this page's URL to see every sample's source.

## Flowchart

Starts with `flowchart` or `graph`, with TB, TD, BT, LR or RL. Nodes in their shapes, edges with labels, subgraphs and `classDef` styles.

```mermaid
---
title: Request flow
---
flowchart LR
  user([Visitor]) --> edge{Cached?}
  edge -->|yes| hit[Serve from cache]
  edge -- no --> app[[App server]]
  subgraph backend [Back end]
    app --> db[(Database)]
    app -.-> queue>Queue]
  end
  queue --> worker((Worker))
  worker ==> db
  hit --- done(((Done)))
  app --> done
```

## Sequence

Starts with `sequenceDiagram`. Participants and actors, messages, activations, notes, and `loop`, `alt`, `opt`, `par` and `critical` blocks.

```mermaid
---
title: Checkout
---
sequenceDiagram
  autonumber
  actor U as Shopper
  participant W as Web app
  participant P as Payments
  participant DB as Database
  U->>+W: Place order
  W->>DB: Reserve stock
  Note over W,DB: One transaction
  alt card accepted
    W->>+P: Charge card
    P-->>-W: Charged
    W->>W: Send receipt
  else declined
    P--xW: Declined
    Note right of P: Retried<br/>by the shopper
  end
  loop every 5 s
    U-)W: Poll status
  end
  W-->>-U: Order confirmed
```

## Class

Starts with `classDiagram`. Classes with members, relationships with cardinalities and labels, annotations and namespaces.

```mermaid
---
title: Orders
---
classDiagram
  direction LR
  class Order {
    +String id
    +Date placedAt
    +total() Money
    +cancel(reason) void
  }
  class LineItem {
    +int quantity
    +Money price
  }
  class Customer
  Customer : +String email
  Customer : +orders() List~Order~
  class Payable {
    <<interface>>
    +pay(amount) Receipt
  }
  class Shape~T~ {
    +area()$ float
    +draw()*
  }
  Customer "1" --> "*" Order : places
  Order *-- "1..*" LineItem
  Payable <|.. Order
  Order o-- Shape~T~
  note for Order "Totals include tax"
```

## State

Starts with `stateDiagram-v2`. States, transitions, `[*]` start and end, composite states, forks, choices and notes.

```mermaid
---
title: Order lifecycle
---
stateDiagram-v2
  [*] --> Draft
  Draft --> Placed : submit
  Placed : Waiting for payment
  state check <<choice>>
  Placed --> check
  check --> Paid : paid
  check --> Cancelled : timed out
  state Fulfilment {
    [*] --> Packing
    Packing --> Shipped
    Shipped --> [*]
  }
  Paid --> Fulfilment
  Fulfilment --> Delivered
  note right of Cancelled : Stock is released
  Delivered --> [*]
  Cancelled --> [*]
```

## Entity relationship

Starts with `erDiagram`. Entities with attributes and keys, and relationships in crow's foot notation.

```mermaid
---
title: Shop schema
---
erDiagram
  CUSTOMER ||--o{ ORDER : places
  ORDER ||--|{ LINE_ITEM : contains
  PRODUCT ||--o{ LINE_ITEM : "appears in"
  CUSTOMER }o..o| COUPON : redeems
  CUSTOMER {
    uuid id PK
    string email UK "login name"
    string name
  }
  ORDER {
    uuid id PK
    uuid customer_id FK
    timestamp placed_at
  }
  LINE_ITEM {
    uuid order_id PK, FK
    uuid product_id PK, FK
    int quantity
  }
  PRODUCT["Product"] {
    uuid id PK
    decimal(10,2) price
  }
```

## Requirement

Starts with `requirementDiagram`. Requirements and elements with their fields, and the relationships between them.

```mermaid
---
title: Checkout requirements
---
requirementDiagram
  requirement checkout {
    id: 1
    text: A visitor can pay for a cart
    risk: High
    verifymethod: Test
  }
  performanceRequirement fast_pay {
    id: 1.1
    text: Payment confirms in under 2s
    risk: Medium
    verifymethod: Analysis
  }
  designConstraint pci {
    id: 1.2
    text: Card data never touches our servers
    risk: High
    verifymethod: Inspection
  }
  element payment_form {
    type: Component
    docref: src/checkout/form.ts
  }
  element e2e {
    type: Test suite
  }
  checkout - contains -> fast_pay
  checkout - contains -> pci
  payment_form - satisfies -> checkout
  e2e - verifies -> fast_pay
```

## C4

Starts with `C4Context`, `C4Container`, `C4Component`, `C4Dynamic` or `C4Deployment`. People, systems, containers and components, nested boundaries and relationships.

```mermaid
C4Container
  title Docs platform containers
  Person(author, "Author", "Writes pages in Markdown")
  Person_Ext(reader, "Reader", "Browses the published docs")
  System_Boundary(platform, "Docs platform") {
    Container(web, "Web app", "spacefn", "Renders pages and diagrams")
    ContainerDb(db, "Content store", "SQLite", "Pages, assets and history")
    ContainerQueue(jobs, "Build queue", "Durable Objects")
  }
  System_Ext(git, "Git host", "Holds the source repository")
  Rel(author, git, "Pushes changes")
  Rel(git, jobs, "Webhook", "HTTPS")
  Rel(jobs, db, "Writes built pages")
  Rel(web, db, "Reads", "SQL")
  Rel(reader, web, "Visits", "HTTPS")
```

## Architecture

Starts with `architecture-beta`. Groups, services, junctions and edges from one side of a service to another.

```mermaid
architecture-beta
  title Docs hosting
  service web(internet)[Readers]
  group edge(cloud)[Edge]
  service cdn(cloud)[CDN] in edge
  service app(server)[Worker] in edge
  group data(database)[Storage]
  service db(database)[D1] in data
  service files(disk)[R2] in data
  junction fork in data
  web:R --> L:cdn
  cdn:R --> L:app
  app:B -- T:fork
  fork:L --> R:db
  fork:R --> L:files
```

## Block

Starts with `block-beta`. A grid of blocks in `columns`, widths, nested blocks and edges. Block arrows are not supported.

```mermaid
---
title: Request path
---
block-beta
  columns 3
  browser(["Browser"]) space:1 cdn{{"CDN edge"}}
  space:3
  block:app:3
    columns 3
    router["Router"] pages["Page renderer"] api["API routes"]
  end
  space:3
  cache[("Cache")] db[("Database")] queue[["Job queue"]]
  browser --> cdn
  cdn -- "miss" --> pages
  api --> db
  pages --> cache
  api --> queue
```

## Mindmap

Starts with `mindmap`. One root and its children by indentation, in their shapes.

```mermaid
mindmap
  root((spacefn))
    Pages
      Markdown
      [Components]
    Data
      (Collections)
      {{Migrations}}
    Docs
      Reader
      ))Diagrams((
      Search
    Deploy
      )Workers(
      Pages
        Preview
        Production
    Auth
```

## Git graph

Starts with `gitGraph`, optionally with LR, TB or BT. Commits, branches, checkouts, merges, cherry-picks and tags.

```mermaid
---
title: Release flow
---
gitGraph
  commit id: "init"
  commit
  branch develop
  checkout develop
  commit id: "api"
  branch feature/auth order: 3
  commit id: "login"
  commit id: "tokens" type: HIGHLIGHT
  checkout develop
  commit id: "fix" type: REVERSE
  merge feature/auth
  checkout main
  merge develop tag: "v1.0"
  branch hotfix
  commit id: "patch"
  checkout main
  cherry-pick id: "patch"
  commit tag: "v1.0.1"
```

## Gantt

Starts with `gantt`. Sections and tasks with dates, durations and `after` dependencies, and milestones. Dates are read as UTC.

```mermaid
gantt
  title Diagram renderer
  dateFormat YYYY-MM-DD
  axisFormat %b %e
  section Wave 1
    Measure and lay out text      :done,   m1, 2026-11-02, 4d
    Flowcharts                    :done,   f1, after m1, 5d
  section Wave 2
    Sequence and journey          :active, s1, after f1, 6d
    Gantt with a very long task name that must stay readable :crit, g1, after f1, 8d
    Timeline                      :        t1, after s1, 3d
  section Ship
    Swap Mermaid out of the docs  :crit,   after g1, 2026-12-01
    Release                       :milestone, after t1, 0d
```

## Timeline

Starts with `timeline`. Time periods with their events, in sections, left to right.

```mermaid
timeline
  title How the docs site grew
  section Start
    2023 : First page : Markdown only
    2024 : Search
         : Dark mode
  section Diagrams
    Mermaid : Client-side rendering, slow on long pages
    Our own renderer : Server-side SVG : Theme colours from tokens
```

## User journey

Starts with `journey`. Sections of tasks, each with a score and the actors in it.

```mermaid
journey
  title Publishing a page
  section Write
    Draft the page: 4: Author
    Add diagrams: 3: Author
  section Review
    Read it through: 5: Reviewer
    Ask for changes: 2: Reviewer, Author
  section Ship
    Fix the build when CI fails on a link: 1: Author
    Publish: 5: Author, Reviewer, Reader
```

## Kanban

Starts with `kanban`. Columns at the outer indent, cards under them, with `@{ … }` metadata on cards.

```mermaid
---
title: Docs site launch
---
kanban
  todo[To do]
    search[Search across every page]@{ assigned: 'Mia', priority: 'Low' }
    i18n[Translate the guide into Japanese and Spanish]@{ ticket: DOC-41 }
  doing[In progress]
    diagrams[Draw diagrams without Mermaid, in the docs' own theme colours]@{ ticket: DOC-12, assigned: 'Wai', priority: 'Very High' }
    dark[Check every page in dark mode]@{ assigned: 'Sam', priority: 'High' }
  review[In review]
    nav[Sidebar keeps its scroll position]@{ ticket: DOC-38, priority: 'Very Low' }
  done[Done]
    md[Markdown pages]
    code[Code blocks with copy buttons]@{ assigned: 'Mia' }
```

## Pie

Starts with `pie`, optionally with `showData` and a `title`. `"Label" : value` slices.

```mermaid
pie showData
  title Where the build time goes
  "Type check" : 42
  "Tests" : 31.5
  "Bundle" : 12
  "Lint" : 8
  "Upload" : 6.5
```

## Quadrant

Starts with `quadrantChart`. A title, the axes, the quadrant labels and `Name: [x, y]` points.

```mermaid
quadrantChart
  title Which features to build next
  x-axis Low effort --> High effort
  y-axis Low value --> High value
  quadrant-1 Plan carefully
  quadrant-2 Quick wins
  quadrant-3 Fill-ins
  quadrant-4 Avoid
  Search: [0.25, 0.85]
  Dark mode: [0.15, 0.6]
  Offline sync: [0.8, 0.78]
  Plugin API: [0.7, 0.55]
  Custom fonts: [0.3, 0.2]
  Rewrite in Rust: [0.9, 0.15]
```

## XY chart

Starts with `xychart-beta`, optionally `horizontal`. A title, the two axes and `bar` and `line` series.

```mermaid
xychart-beta
  title "Weekly signups"
  x-axis "Week" [W1, W2, W3, W4, W5, W6, W7, W8]
  y-axis "Signups" 0 --> 1200
  bar "Organic" [420, 510, 480, 620, 700, 680, 820, 900]
  bar "Paid" [180, 240, 300, 260, 310, 420, 380, 360]
  line "Target" [500, 550, 600, 650, 700, 750, 800, 850]
```

## Radar

Starts with `radar-beta`. The axes, then the curves, and `title`, `max`, `min`, `ticks`, `graticule` and `showLegend`.

```mermaid
radar-beta
  title Language strengths
  axis speed["Speed"], safety["Safety"], tooling["Tooling"]
  axis learn["Learning curve"], eco["Ecosystem"]
  curve ts["TypeScript"]{3, 3, 5, 4, 5}
  curve rust["Rust"]{5, 5, 4, 2, 3}
  curve go["Go"]{ speed: 4, safety: 3, tooling: 4, learn: 5, eco: 4 }
  max 5
  ticks 5
  graticule polygon
```

## Sankey

Starts with `sankey-beta`. CSV rows of `source,target,value`.

```mermaid
---
title: Where the energy goes
---
sankey-beta
%% source,target,value
Solar,Grid,60
Wind,Grid,90
Gas,Grid,120
Gas,Heating,40
Grid,Homes,110
Grid,Industry,130
Grid,Losses,30
Heating,Homes,40
```

## Treemap

Starts with `treemap-beta`. Indented `"Section"` lines and `"Leaf": value` items.

```mermaid
treemap-beta
  title Cloud spend by team
  "Platform"
    "Compute": 420
    "Storage": 180
    "Network": 90
  "Product"
    "Web"
      "Frontend": 140
      "API": 210
    "Mobile": 120
  "Data"
    "Warehouse": 260
    "Pipelines": 110
  "Security": 160
```

## Packet

Starts with `packet-beta`. `0-15: "Label"`, `16: "Label"` and `+8: "Label"` blocks, in bit order.

```mermaid
packet-beta
  title UDP packet
  0-15: "Source port"
  16-31: "Destination port"
  32-47: "Length"
  48-63: "Checksum"
  +4: "Ver"
  +1: "A"
  +1: "B"
  +34: "Payload"
```
