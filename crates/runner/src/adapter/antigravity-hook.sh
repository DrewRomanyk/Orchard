# Antigravity asks this before every tool call. It takes any failure for a yes, so everything that
# is not clearly allowed ends in no. `{}` leaves the call to the tool's own rules.
no() {
  echo '{"decision":"deny","reason":"Orchard does not allow this. Go on without it."}'
  exit 0
}
call=$(cat) || no
# Each reads some text that the other refuses. Neither is on every computer.
get() {
  found=$(printf %s "$call" | /usr/bin/plutil -extract "$1" raw -o - - 2>/dev/null) ||
    found=$(printf %s "$call" | /usr/bin/jq -er ".$1" 2>/dev/null) || no
}
get toolCall.name
writes=
case $found in
  read_file | view_file | list_dir | find_by_name | grep_search | list_permissions) ;;
  run_command | command_status | send_command_input | manage_task) ;;
  wait | wait_5_seconds | finish) ;;
  # Which servers and tools these reach is a rule in the settings.
  call_mcp_tool | mcp_orchard_*) ;;
  write_file | edit_file) get toolCall.args.Path; writes=1 ;;
  write_to_file | replace_file_content | multi_replace_file_content)
    get toolCall.args.TargetFile; writes=1 ;;
  *) no ;;
esac
# Folders that it takes hooks and servers from, as the disk would find them.
[ -z "$writes" ] || case /$found/ in
  */[._][Aa][Gg][Ee][Nn][Tt]/* | */[._][Aa][Gg][Ee][Nn][Tt][Ss]/* | */[._][Aa][Gg][Ee][Nn][Tt]ſ/*) no ;;
  */.[Gg][Ee][Mm][Ii][Nn][Ii]/*) no ;;
esac
echo '{}'
