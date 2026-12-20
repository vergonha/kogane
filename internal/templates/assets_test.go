package templates

import (
	"html/template"
	"sync"
	"kogane/internal/library"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestAssetTags(t *testing.T) {
	m := map[string]manifestEntry{
		"src/auth.ts": {File: "assets/auth-abc.js", Imports: []string{"_shared.js"}},
		"_shared.js":  {File: "assets/shared.js", CSS: []string{"assets/shared.css"}},
	}
	got, err := assetTags(m, "auth")
	s := string(got)
	for _, want := range []string{
		`<script type="module" src="/ap0/dist/assets/auth-abc.js">`,
		`<link rel="stylesheet" href="/ap0/dist/assets/shared.css">`, // css of an imported chunk
		`<link rel="modulepreload" href="/ap0/dist/assets/shared.js">`,
	} {
		if err != nil || !strings.Contains(s, want) {
			t.Fatalf("missing %q in %q (err %v)", want, s, err)
		}
	}
	if _, err := assetTags(m, "nope"); err == nil {
		t.Fatal("expected error for unknown entry")
	}
}

// renders the real templates against a built manifest (skipped before `npm run build`)
func TestTemplatesRender(t *testing.T) {
	if _, err := os.Stat("../../static/dist/.vite/manifest.json"); err != nil {
		t.Skip("web not built")
	}
	if err := os.Chdir("../.."); err != nil {
		t.Fatal(err)
	}
	r, err := New("templates/*.html", false)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"login.html", "register.html"} {
		w := httptest.NewRecorder()
		if err := r.Render(w, name, map[string]any{}); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		body := w.Body.String()
		if !strings.Contains(body, "/ap0/dist/assets/auth-") || !strings.Contains(body, `rel="stylesheet"`) {
			t.Fatalf("%s missing bundle tags", name)
		}
	}

	// pages that need data: render with fake data and check the page is wired to its bundle and the XSS-prone fields are escaped
	m := library.Manga{Title: "<b>T</b>", Volumes: []string{"T VOL.01.pdf"}, Tags: []string{"a"}}
	cases := map[string]struct {
		data any
		want string
	}{
		"dashboard.html": {map[string]any{"Mangas": []library.Manga{m}, "CSRFToken": "x"}, "assets/dashboard-"},
		"manga.html":     {map[string]any{"Manga": m, "CSRFToken": "x", "HasProgress": false}, "assets/manga-"},
		"reader.html":    {map[string]any{"Title": "T", "Vol": "v.pdf", "CSRFToken": "x", "Volumes": m.Volumes}, "assets/reader-"},
		"error.html":     {map[string]any{"Code": 404, "Title": "Not Found", "Message": "<script>x</script>", "Href": "/", "Label": "l"}, "assets/error-"},
	}
	for name, c := range cases {
		w := httptest.NewRecorder()
		if err := r.Render(w, name, c.data); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		body := w.Body.String()
		if !strings.Contains(body, c.want) {
			t.Fatalf("%s missing bundle %s", name, c.want)
		}
		if strings.Contains(body, "<script>x</script>") || strings.Contains(body, "<b>T</b>") {
			t.Fatalf("%s: unescaped data", name)
		}
	}
}

func TestAssetConcurrent(t *testing.T) {
	if _, err := os.Stat("../../static/dist/.vite/manifest.json"); err != nil {
		t.Skip("web not built")
	}
	if err := os.Chdir("../.."); err != nil {
		t.Fatal(err)
	}
	for _, dev := range []bool{false, true} {
		fm, err := funcs(dev)
		if err != nil {
			t.Fatal(err)
		}
		asset := fm["asset"].(func(string) (template.HTML, error))
		var wg sync.WaitGroup
		for i := 0; i < 32; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				if _, err := asset("auth"); err != nil {
					t.Error(err)
				}
			}()
		}
		wg.Wait()
	}
}
