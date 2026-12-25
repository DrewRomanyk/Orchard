// Runs in the frame of a panel, before anything of its own. It is no wall: a panel written for it gets a
// fresh window from a frame inside the frame. In Chrome the headers close both all the same. In Safari
// nothing does, and tests/panel/closed-frame.spec.ts lists what is left.
delete window.RTCPeerConnection;
delete window.webkitRTCPeerConnection;
// A frame can take the whole page back in its history.
for (const each of ["back", "forward", "go"]) History.prototype[each] = () => {};
