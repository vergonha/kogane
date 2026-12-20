package templates

import (
	"html/template"
	"net/http"
)

type Renderer struct {
	development bool
	glob        string
	tmpl        *template.Template
	funcs       template.FuncMap
}

func New(glob string, development bool) (*Renderer, error) {
	fm, err := funcs(development)
	if err != nil {
		return nil, err
	}

	renderer := &Renderer{
		development: development,
		glob:        glob,
		funcs:       fm,
	}

	if development {
		return renderer, nil
	}

	tmpl, err := template.New("").Funcs(renderer.funcs).ParseGlob(glob)
	if err != nil {
		return nil, err
	}

	renderer.tmpl = tmpl
	return renderer, nil
}

func (r *Renderer) Render(
	w http.ResponseWriter,
	name string,
	data any,
) error {
	if r.development {
		tmpl, err := template.New("").Funcs(r.funcs).ParseGlob(r.glob)
		if err != nil {
			return err
		}

		return tmpl.ExecuteTemplate(w, name, data)
	}

	return r.tmpl.ExecuteTemplate(w, name, data)
}
