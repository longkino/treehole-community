-- Map the existing six-digit community alias to a unique 30 x 30 x 1000
-- pseudonym. No global account field is used, even for the initial backfill.
ALTER TABLE members ADD COLUMN auto_nickname TEXT GENERATED ALWAYS AS (
    substr('薄荷晚风松林雾谷云端晴空雨夜星河月下晨露暖阳山间林间夏日秋千南风北海海边晨光青苔极光彩虹竹林橘子栗子白桃雪山清泉春野银杏', 1 + 2 * ((alias - 100000) / 30000), 2) ||
    substr('水獭小鹿松鼠白鲸海豹云雀小熊海鸥山雀小狐树懒海獭小猫熊猫浣熊鲸鱼企鹅萤火小兔小狼袋鼠树蛙小狗刺猬蝴蝶海豚小象燕子蜗牛考拉', 1 + 2 * (((alias - 100000) / 1000) % 30), 2) ||
    printf('%03d', alias % 1000)
) VIRTUAL;
ALTER TABLE members ADD COLUMN nickname TEXT NOT NULL DEFAULT '';
ALTER TABLE members ADD COLUMN nickname_key TEXT NOT NULL DEFAULT '';
UPDATE members SET nickname = auto_nickname, nickname_key = auto_nickname;
CREATE UNIQUE INDEX members_by_nickname ON members(community_id, nickname_key);

-- New memberships use the same generator. If a customized name has taken
-- the candidate already, the enrollment transaction retries with a new alias.
CREATE TRIGGER assign_member_nickname AFTER INSERT ON members WHEN NEW.nickname = '' BEGIN
  UPDATE members SET nickname = auto_nickname, nickname_key = auto_nickname
    WHERE community_id = NEW.community_id AND user_id = NEW.user_id;
END;
