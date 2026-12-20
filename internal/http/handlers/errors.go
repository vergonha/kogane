package handlers

import (
	"log"
	"net/http"
)

type errorPageData struct {
	Code                        int
	Title, Message, Href, Label string
}

// errorPage renders the styled error page for browser-facing routes.
// Status code and message are the same as the plain http.Error it replaces;
// API/pdf/cover endpoints keep plain text because scripts consume them.
func (h *Handler) errorPage(w http.ResponseWriter, code int, message string) {
	title := http.StatusText(code)
	href, label := "/dashboard", "← library"
	if code == http.StatusUnauthorized || code == http.StatusForbidden || code == http.StatusTooManyRequests {
		href, label = "/", "← sign in"
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	err := h.Renderer.Render(w, "error.html", errorPageData{code, title, message, href, label})
	if err != nil {
		log.Printf("template error.html: %v", err)
	}
}

func (h *Handler) notFound(w http.ResponseWriter) {
	h.errorPage(w, http.StatusNotFound, "nothing here. the page moved, or never existed.")
}
