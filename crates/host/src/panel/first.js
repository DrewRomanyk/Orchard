// Runs in the frame of a panel, before anything of its own.
// Where the browser does not know Connection-Allowlist, no policy closes these two.
delete window.RTCPeerConnection;
delete window.webkitRTCPeerConnection;
// In Safari a frame can take the whole page back in its history.
for (const each of ["back", "forward", "go"]) History.prototype[each] = () => {};
