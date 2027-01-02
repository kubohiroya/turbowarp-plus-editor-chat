// SPDX-License-Identifier: MPL-2.0
/** What the host lets this package do on GitHub. This package never calls GitHub itself and never sees a token. */

export interface IssueSummary {number: number; title: string}
/** GitHub's word for how the author belongs to the repository, such as `OWNER` or `NONE`. */
export type Association = string;
export interface IssueText extends IssueSummary {body: string; association: Association}
export interface IssueComment {
    id: number;
    body: string;
    login: string;
    association: Association;
    /** Written with the account this host uses. */
    mine: boolean;
    /** As GitHub writes times, such as `2027-01-02T03:04:05Z`. */
    createdAt: string;
    updatedAt: string;
}
export interface CommentPage {comments: IssueComment[]; more: boolean; etag?: string}

/** One repository. Everything here is about this one, also after another project was opened in the editor. */
export interface IssueRepository {
    /** GitHub's number of the repository. */
    readonly id: number;
    /** `owner/name`. */
    readonly name: string;
    readonly private: boolean;
    readonly canWrite: boolean;
    /** The open Issues, the latest first. */
    listIssues(page: number): Promise<{issues: IssueSummary[]; more: boolean}>;
    readIssue(number: number): Promise<IssueText>;
    /** In the order they were made. `since` leaves out what has not changed from that time on. */
    listComments(number: number, options: {page: number; since?: string; etag?: string}): Promise<CommentPage | 'unchanged'>;
    /** The same `requestId` with the same text must not make a second one. */
    createIssue(draft: {title: string; body: string}, requestId: string): Promise<{number: number}>;
    addComment(number: number, body: string, requestId: string): Promise<{id: number; updatedAt: string}>;
    editComment(id: number, body: string): Promise<{updatedAt: string}>;
}
export interface IssueLogHost {
    /** The repository of the project that is open; `undefined` without one, or when nobody is signed in. */
    current(): Promise<IssueRepository | undefined>;
    /** As it is at the moment, by `owner/name`; `undefined` when this person cannot see it. */
    open(name: string): Promise<IssueRepository | undefined>;
}

/** Anyone can comment in a public repository, so only these are believed about a conversation. */
export const trusted = ({association}: {association: Association}) => ['OWNER', 'MEMBER', 'COLLABORATOR'].includes(association);

export async function allComments(repository: IssueRepository, number: number) {
    const comments: IssueComment[] = [];
    for (let page = 1; ; page++) {
        const answer = await repository.listComments(number, {page});
        if (answer === 'unchanged') throw new Error('Comments were not listed');
        comments.push(...answer.comments);
        if (!answer.more) return comments;
    }
}
