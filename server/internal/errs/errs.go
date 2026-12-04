package errs

import (
	"encoding/json"
	"net/http"
)

type Code string

const (
	ErrBadRequest       Code = "ERR_BAD_REQUEST"
	ErrMethodNotAllowed Code = "ERR_METHOD_NOT_ALLOWED"
	ErrOriginForbidden  Code = "ERR_ORIGIN_FORBIDDEN"
	ErrRateLimited      Code = "ERR_RATE_LIMITED"
	ErrInvalidRoomID    Code = "ERR_INVALID_ROOM_ID"
	ErrRoomFull         Code = "ERR_ROOM_FULL"
	ErrRoomBlacklisted  Code = "ERR_ROOM_BLACKLISTED"
	ErrMaxRooms         Code = "ERR_MAX_ROOMS"
	ErrMaxRoomsPerIP    Code = "ERR_MAX_ROOMS_PER_IP"
	ErrRelayDisabled    Code = "ERR_RELAY_DISABLED"
	ErrQuotaExceeded    Code = "ERR_QUOTA_EXCEEDED"
	ErrFrameTooLarge    Code = "ERR_FRAME_TOO_LARGE"
	ErrKicked           Code = "ERR_KICKED"
	ErrRoomDissolved    Code = "ERR_ROOM_DISSOLVED"
	ErrConnInterrupted  Code = "ERR_CONN_INTERRUPTED"
	ErrInternal         Code = "ERR_INTERNAL"
)

type AppError struct {
	Code       Code
	HTTPStatus int
	WSCode     int
}

func (e AppError) Error() string {
	return string(e.Code)
}

var (
	BadRequest       = AppError{Code: ErrBadRequest, HTTPStatus: http.StatusBadRequest, WSCode: 4000}
	MethodNotAllowed = AppError{Code: ErrMethodNotAllowed, HTTPStatus: http.StatusMethodNotAllowed, WSCode: 4005}
	OriginForbidden  = AppError{Code: ErrOriginForbidden, HTTPStatus: http.StatusForbidden, WSCode: 4003}
	RateLimited      = AppError{Code: ErrRateLimited, HTTPStatus: http.StatusTooManyRequests, WSCode: 4029}
	InvalidRoomID    = AppError{Code: ErrInvalidRoomID, HTTPStatus: http.StatusBadRequest, WSCode: 4001}
	RoomFull         = AppError{Code: ErrRoomFull, HTTPStatus: http.StatusConflict, WSCode: 4009}
	RoomBlacklisted  = AppError{Code: ErrRoomBlacklisted, HTTPStatus: http.StatusGone, WSCode: 4010}
	MaxRooms         = AppError{Code: ErrMaxRooms, HTTPStatus: http.StatusServiceUnavailable, WSCode: 4013}
	MaxRoomsPerIP    = AppError{Code: ErrMaxRoomsPerIP, HTTPStatus: http.StatusTooManyRequests, WSCode: 4014}
	RelayDisabled    = AppError{Code: ErrRelayDisabled, HTTPStatus: http.StatusForbidden, WSCode: 4020}
	QuotaExceeded    = AppError{Code: ErrQuotaExceeded, HTTPStatus: http.StatusTooManyRequests, WSCode: 4021}
	FrameTooLarge    = AppError{Code: ErrFrameTooLarge, HTTPStatus: http.StatusRequestEntityTooLarge, WSCode: 4022}
	Kicked           = AppError{Code: ErrKicked, HTTPStatus: http.StatusForbidden, WSCode: 4023}
	RoomDissolved    = AppError{Code: ErrRoomDissolved, HTTPStatus: http.StatusGone, WSCode: 4024}
	ConnInterrupted  = AppError{Code: ErrConnInterrupted, HTTPStatus: http.StatusRequestTimeout, WSCode: 4025}
	Internal         = AppError{Code: ErrInternal, HTTPStatus: http.StatusInternalServerError, WSCode: 4500}
)

type ErrorResponse struct {
	V    int  `json:"v"`
	Code Code `json:"code"`
}

func WriteHTTP(w http.ResponseWriter, err AppError) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(err.HTTPStatus)
	_ = json.NewEncoder(w).Encode(ErrorResponse{
		V:    1,
		Code: err.Code,
	})
}
