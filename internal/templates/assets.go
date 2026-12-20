package templates

import (
	"encoding/json"
	"fmt"
	"html"
	"html/template"
	"os"
	"strings"
)

const manifestPath = "./static/dist/.vite/manifest.json"

const assetBase = "/ap0/dist/"

type manifestEntry struct {
	File    string   `json:"file"`
	CSS     []string `json:"css"`
	Imports []string `json:"imports"`
}

// assetTags builds the tags for a Vite entry ("src/<name>.ts"): stylesheets from the
// entry and every chunk it imports, modulepreload for those chunks, then the entry script.
// Values come from our own build manifest and are escaped anyway.
func assetTags(manifest map[string]manifestEntry, name string) (template.HTML, error) {
	e, ok := manifest["src/"+name+".ts"]
	if !ok {
		return "", fmt.Errorf("asset %q not in manifest", name)
	}

	var css, chunks []string
	seen := map[string]bool{}
	var walk func(key string, ent manifestEntry)
	walk = func(key string, ent manifestEntry) {
		css = append(css, ent.CSS...)
		for _, imp := range ent.Imports {
			if seen[imp] {
				continue
			}
			seen[imp] = true
			if c, ok := manifest[imp]; ok {
				chunks = append(chunks, c.File)
				walk(imp, c)
			}
		}
	}
	walk("src/"+name+".ts", e)

	var b strings.Builder
	for _, c := range css {
		fmt.Fprintf(&b, `<link rel="stylesheet" href="%s">`+"\n", html.EscapeString(assetBase+c))
	}
	for _, c := range chunks {
		fmt.Fprintf(&b, `<link rel="modulepreload" href="%s">`+"\n", html.EscapeString(assetBase+c))
	}
	fmt.Fprintf(&b, `<script type="module" src="%s"></script>`, html.EscapeString(assetBase+e.File))
	return template.HTML(b.String()), nil
}

func loadManifest() (map[string]manifestEntry, error) {
	data, err := os.ReadFile(manifestPath)
	if err != nil {
		return nil, err
	}
	m := map[string]manifestEntry{}
	return m, json.Unmarshal(data, &m)
}

// funcs: manifest is re-read per call in development, once otherwise.
func funcs(development bool) template.FuncMap {
	var cached map[string]manifestEntry
	return template.FuncMap{
		"asset": func(name string) (template.HTML, error) {
			m := cached
			if m == nil || development {
				var err error
				if m, err = loadManifest(); err != nil {
					return "", err
				}
				cached = m
			}
			return assetTags(m, name)
		},
	}
}
