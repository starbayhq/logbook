---
up: "[[Pier]]"
---
# How we link, see [[Pier]]

Write `[[Projects/Harbor]]` or ``[`plan`](Projects/Harbor.md)`` to reach [[Pier#Lights|the lights]]. In a long
paragraph, code such as `[the plan](Projects/Harbor.md) or
[[Projects/Harbor]]` can go on in the next line, and [this](Garden/Pier.md#Lights%20out
"Plan") is a link again. So is \`[[Pier#^lamp]]\`.

Signs with a \ are only signs: \[[Projects/Harbor]], \[x](Projects/Harbor.md) and [x\](Projects/Harbor.md).
But \\[[Pier]] and [a \] b](Garden/Pier.md) are links. One ` alone is no code: [[Pier]].

- ```md
  [[Projects/Harbor]]
  ```
- [ ] Ask at the [harbor](Garden/Pier.md)

      [[Projects/Harbor]]

  ![[Pier]]
  - Deeper, ![[Pier#Lights|the lights]]

    ~~~
    ![x](Projects/Harbor.md)
    ~~~

    [![Plan](Projects/pier.png)](Garden/Pier.md)

1. First

   ````md
   ```
   [[Projects/Harbor]]
   ```
   ````

   [[Pier]]

> - ```
>   [[Projects/Harbor]]
>   ```
>
>       [[Projects/Harbor]]
>
> [[Pier]]

## The old plan
    [[Projects/Harbor]]

| Where | How |
| --- | --- |
| [[Pier\|the plan]] | `[[Projects/Harbor]]` |
| [plan](<Garden/Pier.md> "Plan") | \`[[Pier]]\` |

    [[Projects/Harbor]]

%% Not before [[Pier]] is done %%

The plan[^1] and [the map][map].

[^1]: It is in [[Pier]].

    See also [[Pier]].

        [[Projects/Harbor]]

[map]: <Garden/Pier.md> "Map"
