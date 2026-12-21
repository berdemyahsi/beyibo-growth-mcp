# Beyibo review teardown preview

Run from the repository root with a [Hub-capable treg CLI](https://github.com/superdesigndev/treg/blob/main/USAGE.md). Local treg 1.3.3 lacks Hub. Stop if help does not list init and run.

```sh
treg hub --help
treg hub init beyibo-review-preview --dir distribution/treg/preview
```

Configure the generated recipe with a registered endpoint for POST `/v1/tools/generate_review_teardown` from [OpenAPI](../../docs/openapi.json). Map the boolean input `useSample` to the body. Keep credentials and real reviews out of the recipe. Set the generated check.json sample input to `{"useSample":true}` and check for a nonempty markdownReport and qualified=true.

```sh
node -e 'for (const f of ["recipe","check"]) JSON.parse(require("fs").readFileSync("distribution/treg/preview/"+f+".json","utf8"))'
```

After the endpoint is available, the following unpublished run uses the caller’s treg token and may incur charges. Inspect the trace for the sample body and expected output. The CLI runs check.json automatically at publication. Stop before publication.

```sh
treg hub run distribution/treg/preview --input useSample=true
```
