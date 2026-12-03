package main

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"
)

type Plugin struct{ plugin.MattermostPlugin }

func main() { plugin.ClientMain(&Plugin{}) }

type List struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type Card struct {
	ID        string `json:"id"`
	ListID    string `json:"list_id"`
	Title     string `json:"title"`
	Desc      string `json:"description"`
	CreatorID string `json:"creator_id"`
	UpdatedBy string `json:"updated_by"`
	UpdatedAt int64  `json:"updated_at"`
}

type Board struct {
	Schema    int    `json:"schema"`
	ChannelID string `json:"channel_id"`
	Name      string `json:"name"`
	Version   int64  `json:"version"`
	CanEdit   bool   `json:"can_edit"`
	Lists     []List `json:"lists"`
	Cards     []Card `json:"cards"`
}

type Action struct {
	Version int64  `json:"version"`
	Kind    string `json:"kind"`
	ID      string `json:"id"`
	ListID  string `json:"list_id"`
	Title   string `json:"title"`
	Desc    string `json:"description"`
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func fail(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

func (p *Plugin) ServeHTTP(_ *plugin.Context, w http.ResponseWriter, r *http.Request) {
	user := r.Header.Get("Mattermost-User-ID")
	if user == "" {
		fail(w, 401, "Sign in to Mattermost")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 3 || parts[0] != "api" || parts[1] != "boards" || !model.IsValidId(parts[2]) {
		fail(w, 404, "Board not found")
		return
	}
	if r.Method != "GET" && r.Method != "POST" {
		fail(w, 405, "Method not allowed")
		return
	}
	if r.Method == "POST" && r.Header.Get("X-Requested-With") != "XMLHttpRequest" {
		fail(w, 403, "Missing request protection header")
		return
	}
	channelID := parts[2]
	// Require explicit membership even for public channels. Do not expose boards
	// merely because someone can discover the containing channel.
	member, memberErr := p.API.GetChannelMember(channelID, user)
	if memberErr != nil || member == nil || !p.API.HasPermissionToChannel(user, channelID, model.PermissionReadChannel) {
		fail(w, 403, "Join this channel to access its board")
		return
	}
	channel, channelErr := p.API.GetChannel(channelID)
	if channelErr != nil || channel == nil {
		fail(w, 404, "Channel not found")
		return
	}
	canEdit := channel.DeleteAt == 0 && p.API.HasPermissionToChannel(user, channelID, model.PermissionCreatePost)
	if r.Method == "POST" && !canEdit {
		fail(w, 403, "This channel board is read-only for you")
		return
	}
	key := "board_" + channelID
	raw, storageErr := p.API.KVGet(key)
	if storageErr != nil {
		fail(w, 500, "Cannot load board")
		return
	}
	board := Board{Schema: 1, ChannelID: channelID, Lists: []List{{"todo", "To Do"}, {"doing", "In Progress"}, {"done", "Done"}}, Cards: []Card{}}
	if len(raw) > 0 {
		if json.Unmarshal(raw, &board) != nil || board.Schema != 1 || board.ChannelID != channelID {
			fail(w, 500, "Unsupported or damaged board data; contact your administrator")
			return
		}
	}
	board.Name, board.CanEdit = channel.DisplayName, canEdit
	if r.Method == "GET" {
		writeJSON(w, 200, board)
		return
	}
	var action Action
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384))
	d.DisallowUnknownFields()
	if d.Decode(&action) != nil || d.Decode(new(any)) != io.EOF {
		fail(w, 400, "Invalid JSON request")
		return
	}
	if action.Version != board.Version {
		fail(w, 409, "The board changed. Refresh before saving; your draft has been kept.")
		return
	}
	if err := apply(&board, action, user); err != nil {
		fail(w, 400, err.Error())
		return
	}
	board.Version++
	updated, err := json.Marshal(board)
	if err != nil || len(updated) > 512*1024 {
		fail(w, 400, "Board storage limit reached; shorten descriptions or remove unused cards")
		return
	}
	swapped, casErr := p.API.KVCompareAndSet(key, raw, updated)
	if casErr != nil {
		fail(w, 500, "Cannot save board")
		return
	}
	if !swapped {
		fail(w, 409, "Another user updated the board. Refresh before saving; your draft has been kept.")
		return
	}
	writeJSON(w, 200, board)
}

func validTitle(title string, max int) bool {
	return strings.TrimSpace(title) != "" && len(title) <= max
}

func apply(b *Board, a Action, user string) error {
	listIndex, cardIndex := -1, -1
	for i, list := range b.Lists {
		if list.ID == a.ListID {
			listIndex = i
		}
	}
	for i, card := range b.Cards {
		if card.ID == a.ID {
			cardIndex = i
		}
	}
	switch a.Kind {
	case "add_list":
		if !validTitle(a.Title, 100) || len(b.Lists) >= 20 {
			return errors.New("Use a list name of 1–100 bytes; at most 20 lists are supported")
		}
		b.Lists = append(b.Lists, List{model.NewId(), strings.TrimSpace(a.Title)})
	case "rename_list":
		if listIndex < 0 || !validTitle(a.Title, 100) {
			return errors.New("Choose a list and a name of 1–100 bytes")
		}
		b.Lists[listIndex].Name = strings.TrimSpace(a.Title)
	case "delete_list":
		if listIndex < 0 || len(b.Lists) <= 1 {
			return errors.New("Keep at least one list")
		}
		for _, card := range b.Cards {
			if card.ListID == a.ListID {
				return errors.New("Move or delete the cards in this list first")
			}
		}
		b.Lists = append(b.Lists[:listIndex], b.Lists[listIndex+1:]...)
	case "add_card", "edit_card":
		if listIndex < 0 || !validTitle(a.Title, 300) || len(a.Desc) > 12000 {
			return errors.New("Choose a list, a title of 1–300 bytes, and a description under 12000 bytes")
		}
		if a.Kind == "add_card" {
			if len(b.Cards) >= 500 {
				return errors.New("At most 500 cards are supported per channel board")
			}
			b.Cards = append(b.Cards, Card{ID: model.NewId(), CreatorID: user})
			cardIndex = len(b.Cards) - 1
		} else if cardIndex < 0 {
			return errors.New("Card not found")
		}
		card := &b.Cards[cardIndex]
		card.Title, card.Desc, card.ListID = strings.TrimSpace(a.Title), a.Desc, a.ListID
		card.UpdatedAt, card.UpdatedBy = time.Now().UnixMilli(), user
	case "move_card":
		if cardIndex < 0 || listIndex < 0 {
			return errors.New("Card or destination list not found")
		}
		card := b.Cards[cardIndex]
		card.ListID, card.UpdatedAt, card.UpdatedBy = a.ListID, time.Now().UnixMilli(), user
		// Cross-list moves append at the bottom, independent of creation order.
		b.Cards = append(append(b.Cards[:cardIndex:cardIndex], b.Cards[cardIndex+1:]...), card)
	case "delete_card":
		if cardIndex < 0 {
			return errors.New("Card not found")
		}
		b.Cards = append(b.Cards[:cardIndex], b.Cards[cardIndex+1:]...)
	default:
		return errors.New("Unknown board action")
	}
	return nil
}
