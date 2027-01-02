// SPDX-License-Identifier: MPL-2.0
// A stand-in for GitHub with an account that uses it. Time moves one second with every write, so that order is known.
export class FakeGitHub {
    constructor({id = 7, name = 'sakura/cat', isPrivate = false, now = Date.UTC(2027, 0, 2, 3, 0)} = {}) {
        Object.assign(this, {id, name, isPrivate, now, writers: new Set(['sakura', 'sora']), issues: [], comments: [], created: new Map(), calls: [], lose: 0, down: false, nextId: 1001});
    }
    at() {return new Date(this.now += 1000).toISOString().replace('.000', '');}
    association(login) {return login === 'sakura' ? 'OWNER' : this.writers.has(login) ? 'COLLABORATOR' : 'NONE';}
    comment(number, login, body) {
        const at = this.at(), item = {id: this.nextId++, number, login, body, createdAt: at, updatedAt: at};
        this.comments.push(item);
        return item;
    }
    edit(id, body) {Object.assign(this.comments.find(item => item.id === id), {body, updatedAt: this.at()});}
    remove(id) {this.comments = this.comments.filter(item => item.id !== id);}
    of(number = 1) {return this.comments.filter(item => item.number === number);}
    writes() {return this.calls.filter(([name]) => ['add', 'edit'].includes(name));}
    host(login) {
        const call = (name, ...rest) => {
            this.calls.push([name, login, ...rest]);
            if (this.down) throw Error('GitHub is down');
        };
        // The work is done, but the answer does not arrive.
        const answer = value => {
            if (this.lose > 0) {this.lose--; throw Error('The answer was lost');}
            return value;
        };
        const once = (requestId, make) => {
            if (!this.created.has(requestId)) this.created.set(requestId, make());
            return this.created.get(requestId);
        };
        const open = async name => {
            call('open');
            if (name !== this.name || (this.isPrivate && !this.writers.has(login))) return undefined;
            return {id: this.id, name, private: this.isPrivate, canWrite: this.writers.has(login),
                listIssues: async page => {call('issues'); return {issues: this.issues.toReversed().slice(page * 2 - 2, page * 2).map(({number, title}) => ({number, title})), more: this.issues.length > page * 2};},
                readIssue: async number => {
                    call('issue');
                    const issue = this.issues.find(item => item.number === number);
                    return {number, title: issue.title, body: issue.body, association: this.association(issue.login)};
                },
                listComments: async (number, {page, since, etag}) => {
                    call('list', {page, since});
                    const all = this.of(number).filter(item => !since || item.updatedAt >= since);
                    const comments = all.slice((page - 1) * 3, page * 3).map(({number: _, ...item}) => ({...item, association: this.association(item.login), mine: item.login === login}));
                    const tag = JSON.stringify(comments);
                    return etag === tag ? 'unchanged' : {comments, more: all.length > page * 3, etag: tag};
                },
                createIssue: async ({title, body}, requestId) => {
                    call('create');
                    return answer(once(requestId, () => {
                        const issue = {number: this.issues.length + 1, title, body, login};
                        this.issues.push(issue);
                        return {number: issue.number};
                    }));
                },
                addComment: async (number, body, requestId) => {
                    call('add', body);
                    return answer(once(requestId, () => {const {id, updatedAt} = this.comment(number, login, body); return {id, updatedAt};}));
                },
                editComment: async (id, body) => {
                    call('edit', body);
                    if (this.comments.find(item => item.id === id)?.login !== login) throw Error('Not found');
                    this.edit(id, body);
                    return answer({updatedAt: this.comments.find(item => item.id === id).updatedAt});
                }};
        };
        return {open, current: () => open(this.name)};
    }
}
