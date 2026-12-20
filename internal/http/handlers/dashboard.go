package handlers

import (
	"net/http"

	"kogane/internal/database"
	"kogane/internal/library"
)

type dashboardData struct {
	Mangas    library.Library
	CSRFToken string
}

func (h *Handler) Dashboard(w http.ResponseWriter, r *http.Request, session database.Session) {
	h.render(w, "dashboard.html", dashboardData{
		Mangas:    h.Library,
		CSRFToken: session.CSRFToken,
	})
}
