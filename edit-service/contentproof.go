package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"
)

// A successful coordinator run is the only source of this in-memory hint.
// No checkpoint survives a restart. No cache hit extends the verification
// window or permits a command, upload, activation or draft acknowledgement.
type contentProof struct {
	Commit, ReleaseID, VersionID, PublicationToken               string
	ApplicationCommit, ApplicationPackage, Outcome, Verification string
	approval                                                     approvedApplication
	verifiedAt                                                   time.Time
}

func readVerifiedProof(file, head string, app approvedApplication) contentProof {
	var p contentProof
	b, err := readRegularBounded(file, 64*1024)
	if err != nil || json.Unmarshal(b, &p) != nil ||
		(p.Outcome != "already_current" && p.Outcome != "published") ||
		(p.Verification != "release-identity-and-snapshot" && p.Verification != "complete-manifest-and-snapshot") ||
		p.Commit != head || p.ApplicationCommit != app.Source || p.ApplicationPackage != app.Digest ||
		p.ReleaseID == "" || p.VersionID == "" || p.PublicationToken == "" {
		return contentProof{}
	}
	p.approval = app
	p.verifiedAt = time.Now()
	return p
}

func (p contentProof) fresh(head string, now time.Time) bool {
	age := now.Sub(p.verifiedAt)
	return !p.verifiedAt.IsZero() && age >= 0 && age < 30*time.Minute && head == p.Commit
}

// Only a previously verified, unchanged ref may bypass Git fetch. A real
// push always takes the normal fetch path. The hint is cleared before
// preparation so a monitor can never substitute a ref for a checkout.
func (g *GitHub) contentHead(ctx context.Context) (string, error) {
	p := g.verifiedContent
	_, push := ctx.Value(buildQueuedAtKey{}).(time.Time)
	if !push && p.fresh(p.Commit, time.Now()) {
		token, err := g.installationToken(ctx)
		if err != nil {
			return "", err
		}
		var ref struct{ Object struct{ SHA string } }
		if code, err := g.apiGet(ctx, token, "/repos/"+g.cfg.Repo+"/git/ref/heads/main", &ref); err == nil && code == 200 && ref.Object.SHA == p.Commit {
			return p.Commit, nil
		}
	}
	return g.latestBuildHead(ctx)
}

var statusClient = &http.Client{
	Timeout:       10 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func (p contentProof) unchanged(ctx context.Context, c localBuildConfig, token string) (bool, error) {
	// Config.validate restricts the URL to the configured HTTPS Canvas endpoint.
	b, err := readRegularBounded(c.ApplicationPointer, 16*1024)
	var app approvedApplication
	if err != nil || json.Unmarshal(b, &app) != nil || app != p.approval {
		return false, nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.CanvasAPIURL, nil)
	if err != nil {
		return false, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Cache-Control", "no-store")
	res, err := statusClient.Do(req)
	if err != nil {
		return false, err
	}
	defer res.Body.Close()
	var canvas struct {
		PublicationState, PublicationToken, CurrentVersionID string
		CurrentVersion                                       struct{ ID, ReleaseID string }
	}
	const limit = 1024 * 1024
	data, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil || res.StatusCode != http.StatusOK || len(data) > limit || json.Unmarshal(data, &canvas) != nil || canvas.PublicationToken == "" {
		return false, errors.New("canvas status unavailable")
	}
	return canvas.PublicationState == "published" && canvas.PublicationToken == p.PublicationToken &&
		canvas.CurrentVersionID == p.VersionID && canvas.CurrentVersion.ID == p.VersionID && canvas.CurrentVersion.ReleaseID == p.ReleaseID, nil
}
