// Only the signalplan subtree. A parent grant can override these rules.
// Substitute approved Firebase Authentication UIDs at deployment.
export function signalRules(identities, adminId) {
  if (
    !Array.isArray(identities) ||
    !identities.includes(adminId) ||
    identities.some((id) => !/^[a-zA-Z0-9_-]{1,128}$/.test(id))
  )
    throw Error('Check account identifiers')
  const member = 'auth != null && (' + identities.map((id) => "auth.uid == '" + id + "'").join(' || ') + ')'
  const lead = "auth != null && auth.uid == '" + adminId + "'"
  const revision =
    "newData.child('revision').isNumber() && newData.child('revision').val() == (data.exists() ? data.child('revision').val() + 1 : 1)"
  const idCheck = '$id.matches(/^[a-z0-9-]{1,80}$/)'
  const writable = member + ' && newData.exists() && ' + idCheck
  return {
    state: { '.read': member, '.write': false },
    admin: { '.read': lead, '.write': false },
    migrated: { '.read': member, '.write': member + ' && newData.val() == true' },
    catalog: {
      '.read': member,
      $id: {
        '.write': writable,
        '.validate':
          revision +
          " && newData.hasChildren(['name','author','updated','aps','walls','operation']) && newData.child('name').isString() && newData.child('name').val().length < 300 && newData.child('author').val() == auth.uid && newData.child('updated').val() == now && newData.child('aps').isNumber() && newData.child('walls').isNumber() && newData.child('operation').isString()",
      },
    },
    projects: {
      $id: {
        '.read': member,
        '.write': writable,
        '.validate':
          revision + " && newData.child('body').isString() && newData.child('body').val().length <= 1800000",
      },
    },
    drawings: {
      $id: {
        '.read': member,
        '.write': writable + ' && !data.exists()',
        '.validate': 'newData.isString() && newData.val().length <= 15000000',
      },
    },
    host: {
      '.read': member,
      '.write': lead,
      '.validate':
        "newData.hasChildren(['id','updated']) && newData.child('id').isString() && newData.child('updated').val() == now",
    },
    hosted: { '.read': member, '.write': lead, '.validate': 'newData.isBoolean()' },
    queue: {
      '.read': member,
      $request: {
        '.write':
          lead +
          ' || (' +
          member +
          " && ((!data.exists() && newData.child('uid').val() == auth.uid && newData.child('created').val() == now && newData.child('status').val() == 'pending' && newData.child('host').val() == root.child('signalplan/host/id').val() && newData.child('project').isString() && newData.child('project').val().matches(/^[a-z0-9-]{1,80}$/) && newData.child('revision').val() == root.child('signalplan/projects').child(newData.child('project').val()).child('revision').val()) || (!newData.exists() && (!data.exists() || data.child('uid').val() == auth.uid))))",
      },
    },
  }
}
