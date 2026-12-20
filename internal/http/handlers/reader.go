package handlers

import (
	"net/http"

	"kogane/internal/database"
	"kogane/internal/library"
)

func (h *Handler) Reader(w http.ResponseWriter, r *http.Request, session database.Session) {
	title := r.URL.Query().Get("title")
	vol := r.URL.Query().Get("vol")

	if !library.ValidComponent(title) {
		h.errorPage(w, http.StatusBadRequest, "Invalid parameters")
		return
	}

	manga, ok := h.Library.ByTitle(title)
	if !ok {
		h.notFound(w)
		return
	}

	if !manga.HasVolume(vol) {
		h.errorPage(w, http.StatusBadRequest, "Invalid parameters")
		return
	}

	h.render(w, "reader.html", map[string]any{
		"Title":     title,
		"Vol":       vol,
		"VolLabel":  library.VolumeLabel(vol),
		"CSRFToken": session.CSRFToken,
		"Volumes":   manga.Volumes,
	})
}
