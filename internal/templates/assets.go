package templates

import (
	"encoding/json"
	"fmt"
	"html/template"
	"os"
)

const manifestPath = "./static/dist/.vite/manifest.json"

const assetBase = "/ap0/dist/"

type manifestEntry struct {
	File    string   `json:"file"`
	CSS     []string `json:"css"`
	Imports []string `json:"imports"`
}

// assetSet is what the "asset-tags" partial renders: html/template escapes every URL.
type assetSet struct {
	CSS     []string
	Preload []string
	Script  string
}

// assetTags resolves a Vite entry ("src/<name>.ts"): stylesheets from the entry and
// every chunk it imports, modulepreload for those chunks, then the entry script.
func assetTags(manifest map[string]manifestEntry, name string) (assetSet, error) {
	e, ok := manifest["src/"+name+".ts"]
	if !ok {
		return assetSet{}, fmt.Errorf("asset %q not in manifest", name)
	}

	var css, chunks []string
	seen := map[string]bool{}
	var walk func(ent manifestEntry)
	walk = func(ent manifestEntry) {
		css = append(css, ent.CSS...)
		for _, imp := range ent.Imports {
			if seen[imp] {
				continue
			}
			seen[imp] = true
			if c, ok := manifest[imp]; ok {
				chunks = append(chunks, c.File)
				walk(c)
			}
		}
	}
	walk(e)

	set := assetSet{Script: assetBase + e.File}
	for _, c := range css {
		set.CSS = append(set.CSS, assetBase+c)
	}
	for _, c := range chunks {
		set.Preload = append(set.Preload, assetBase+c)
	}
	return set, nil
}

func loadManifest() (map[string]manifestEntry, error) {
	data, err := os.ReadFile(manifestPath)
	if err != nil {
		return nil, err
	}
	m := map[string]manifestEntry{}
	return m, json.Unmarshal(data, &m)
}

// funcs: in production the manifest is read once here and only read afterwards, so
// concurrent requests share it safely and a missing build fails at startup. In
// development it is re-read per call into a local, so rebuilds show up without a restart.
func funcs(development bool) (template.FuncMap, error) {
	var prod map[string]manifestEntry
	if !development {
		var err error
		if prod, err = loadManifest(); err != nil {
			return nil, err
		}
	}

	return template.FuncMap{
		"asset": func(name string) (assetSet, error) {
			m := prod
			if development {
				var err error
				if m, err = loadManifest(); err != nil {
					return assetSet{}, err
				}
			}
			return assetTags(m, name)
		},
	}, nil
}
